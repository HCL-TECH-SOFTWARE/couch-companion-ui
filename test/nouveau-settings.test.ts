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

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { LitElement } from 'lit';
import {
  NOUVEAU_ANALYZERS,
  applyNouveauSettings,
  type CcaNouveauSettings,
  type NouveauIndexEntry,
  type NouveauSettingsChange,
} from '../src/plugins/design-mgmt/nouveau-settings.js';

class WaStub extends LitElement {
  createRenderRoot() {
    return this;
  }
}
for (const tag of ['wa-button', 'wa-icon', 'wa-input', 'wa-select', 'wa-option']) {
  if (!customElements.get(tag)) customElements.define(tag, class extends WaStub {});
}

type Ctl = HTMLElement & { value: string };

async function mount(entry: NouveauIndexEntry, opts: { savedEntry?: NouveauIndexEntry; readOnly?: boolean } = {}) {
  const el = document.createElement('cca-nouveau-settings') as CcaNouveauSettings;
  el.entry = entry;
  if (opts.savedEntry) el.savedEntry = opts.savedEntry;
  if (opts.readOnly) el.readOnly = true;
  const events: NouveauSettingsChange[] = [];
  el.addEventListener('nouveau-settings-change', (e) => events.push((e as CustomEvent).detail));
  document.body.appendChild(el);
  await el.updateComplete;
  return { el, events };
}

const root = (el: Element): ParentNode => el.shadowRoot ?? el;
const q = (el: Element, role: string) => root(el).querySelector(`[data-role="${role}"]`) as Ctl | null;
const qa = (el: Element, role: string) => [...root(el).querySelectorAll(`[data-role="${role}"]`)] as Ctl[];
const optionValues = (ctl: Element) => [...ctl.querySelectorAll('wa-option')].map((o) => o.getAttribute('value'));

async function pick(el: CcaNouveauSettings, ctl: Ctl, value: string) {
  ctl.value = value;
  ctl.dispatchEvent(new Event('change', { bubbles: true }));
  await el.updateComplete;
}

describe('cca-nouveau-settings', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('offers the server default plus the 39 analyzers in order', async () => {
    const { el } = await mount({ index: 'x' });
    const select = q(el, 'default-analyzer')!;
    expect(NOUVEAU_ANALYZERS).toHaveLength(39);
    expect(optionValues(select)).toEqual(['', ...NOUVEAU_ANALYZERS]);
    expect(select.querySelector('wa-option')!.textContent?.trim()).toBe('(server default: standard)');
  });

  it('choosing an analyzer emits default_analyzer; choosing the server default emits null', async () => {
    const { el, events } = await mount({ index: 'x' });
    await pick(el, q(el, 'default-analyzer')!, 'german');
    expect(events).toEqual([{ default_analyzer: 'german' }]);
    await pick(el, q(el, 'default-analyzer')!, '');
    expect(events[1]).toEqual({ default_analyzer: null });
  });

  it('renders existing field analyzers as rows', async () => {
    const { el } = await mount({ index: 'x', field_analyzers: { title_de: 'german', body: 'english' } });
    const rows = qa(el, 'field-row');
    expect(rows).toHaveLength(2);
    expect(q(rows[0], 'field-name')!.value).toBe('title_de');
    expect(q(rows[0], 'field-analyzer')!.value).toBe('german');
    expect(q(rows[1], 'field-name')!.value).toBe('body');
  });

  it('adding a valid row emits the whole field_analyzers map', async () => {
    const { el, events } = await mount({ index: 'x', field_analyzers: { a: 'german' } });
    q(el, 'add-field')!.click();
    await el.updateComplete;
    expect(events).toEqual([]);
    const rows = qa(el, 'field-row');
    expect(rows).toHaveLength(2);
    await pick(el, q(rows[1], 'field-name')!, 'b');
    expect(events).toEqual([{ field_analyzers: { a: 'german', b: 'standard' } }]);
    await pick(el, q(qa(el, 'field-row')[1], 'field-analyzer')!, 'french');
    expect(events[1]).toEqual({ field_analyzers: { a: 'german', b: 'french' } });
  });

  it('a duplicate field name marks both rows, shows the message and emits nothing until resolved', async () => {
    const { el, events } = await mount({ index: 'x', field_analyzers: { a: 'german', b: 'english' } });
    const message = () => q(el, 'duplicate-fields');
    expect(message()).toBeNull();
    await pick(el, q(qa(el, 'field-row')[1], 'field-name')!, 'a');
    expect(events).toEqual([]);
    expect(qa(el, 'field-row')[0].hasAttribute('data-invalid')).toBe(true);
    expect(qa(el, 'field-row')[1].hasAttribute('data-invalid')).toBe(true);
    expect(message()?.textContent?.trim()).toBe(
      "Two rows share a field name. Field-analyzer changes aren't applied until you rename or remove one.",
    );
    // Any other edit stays unapplied while the duplicate exists.
    await pick(el, q(qa(el, 'field-row')[0], 'field-analyzer')!, 'french');
    expect(events).toEqual([]);
    expect(message()).not.toBeNull();
    await pick(el, q(qa(el, 'field-row')[1], 'field-name')!, 'c');
    expect(events).toEqual([{ field_analyzers: { a: 'french', c: 'english' } }]);
    expect(qa(el, 'field-row').some((r) => r.hasAttribute('data-invalid'))).toBe(false);
    expect(message()).toBeNull();
  });

  it('a blank-name row is a draft: no outline, left out of the map, and other edits still emit', async () => {
    const { el, events } = await mount({ index: 'x', field_analyzers: { a: 'german', b: 'english' } });
    q(el, 'add-field')!.click();
    await el.updateComplete;
    const rows = () => qa(el, 'field-row');
    expect(rows()).toHaveLength(3);
    expect(events).toEqual([]);

    await pick(el, q(rows()[0], 'field-analyzer')!, 'french');
    expect(events).toEqual([{ field_analyzers: { a: 'french', b: 'english' } }]);
    expect(rows()[2].hasAttribute('data-invalid')).toBe(false);
    expect(q(el, 'duplicate-fields')).toBeNull();

    // Editing only the draft changes nothing that is applied, so nothing is emitted.
    await pick(el, q(rows()[2], 'field-analyzer')!, 'thai');
    expect(events).toHaveLength(1);

    // Blanking a stored name turns that row into a draft too.
    await pick(el, q(rows()[1], 'field-name')!, '  ');
    expect(events[1]).toEqual({ field_analyzers: { a: 'french' } });
    expect(rows()[1].hasAttribute('data-invalid')).toBe(false);

    // Removing the last named row removes the key, drafts or not.
    q(rows()[0], 'remove-field')!.click();
    await el.updateComplete;
    expect(events[2]).toEqual({ field_analyzers: null });
    expect(rows()).toHaveLength(2);

    await pick(el, q(rows()[1], 'field-name')!, 'c');
    expect(events[3]).toEqual({ field_analyzers: { c: 'thai' } });
  });

  it('a field named __proto__ survives an edit to another row', async () => {
    const { el, events } = await mount({
      index: 'x',
      field_analyzers: JSON.parse('{"__proto__":"german","b":"english"}'),
    });
    expect(q(qa(el, 'field-row')[0], 'field-name')!.value).toBe('__proto__');
    await pick(el, q(qa(el, 'field-row')[1], 'field-analyzer')!, 'french');
    const map = events[0].field_analyzers!;
    expect(Object.hasOwn(map, '__proto__')).toBe(true);
    expect(JSON.stringify(map)).toBe('{"__proto__":"german","b":"french"}');
  });

  it('removing the last row emits field_analyzers: null', async () => {
    const { el, events } = await mount({ index: 'x', field_analyzers: { a: 'german' } });
    q(el, 'remove-field')!.click();
    await el.updateComplete;
    expect(events).toEqual([{ field_analyzers: null }]);
    expect(qa(el, 'field-row')).toHaveLength(0);
  });

  it('offers "(not set: legacy 9)" when lucene_version is missing; without a saved entry, not when it is set', async () => {
    const missing = await mount({ index: 'x' });
    const select = q(missing.el, 'lucene-version')!;
    expect(optionValues(select)).toEqual(['', '9', '10']);
    expect(select.querySelector('wa-option')!.textContent?.trim()).toBe('(not set: legacy 9)');
    document.body.innerHTML = '';
    const set = await mount({ index: 'x', lucene_version: 9 });
    expect(optionValues(q(set.el, 'lucene-version')!)).toEqual(['9', '10']);
    await pick(set.el, q(set.el, 'lucene-version')!, '10');
    expect(set.events).toEqual([{ lucene_version: 10 }]);
  });

  it('offers "(not set: legacy 9)" while the saved entry lacks lucene_version, and picking it emits null', async () => {
    const { el, events } = await mount({ index: 'x' }, { savedEntry: { index: 'x' } });
    await pick(el, q(el, 'lucene-version')!, '10');
    expect(events).toEqual([{ lucene_version: 10 }]);
    el.entry = { index: 'x', lucene_version: 10 }; // the host's echo
    await el.updateComplete;
    expect(optionValues(q(el, 'lucene-version')!)).toEqual(['', '9', '10']);
    await pick(el, q(el, 'lucene-version')!, '');
    expect(events[1]).toEqual({ lucene_version: null });

    document.body.innerHTML = '';
    const modern = await mount({ index: 'x', lucene_version: 10 }, { savedEntry: { index: 'x', lucene_version: 10 } });
    expect(optionValues(q(modern.el, 'lucene-version')!)).toEqual(['9', '10']);
  });

  it('shows the legacy hint for a missing version or 9, not for 10', async () => {
    for (const [v, shown] of [
      [undefined, true],
      [9, true],
      [10, false],
    ] as const) {
      document.body.innerHTML = '';
      const { el } = await mount({ index: 'x', lucene_version: v });
      const hint = q(el, 'lucene-legacy-hint');
      expect(!!hint).toBe(shown);
      if (hint) expect(hint.textContent?.trim()).toBe('New indexes use Lucene 10; switching rebuilds the index.');
    }
  });

  it('shows the rebuild warning when the version differs from savedEntry, treating missing as 9', async () => {
    const cases: [number | undefined, number | undefined, boolean][] = [
      [10, undefined, true],
      [10, 9, true],
      [10, 10, false],
      [undefined, 9, false],
      [9, undefined, false],
      [undefined, 10, true],
    ];
    for (const [cur, saved, shown] of cases) {
      document.body.innerHTML = '';
      const { el } = await mount(
        { index: 'x', lucene_version: cur },
        { savedEntry: { index: 'x', lucene_version: saved } },
      );
      const w = q(el, 'lucene-rebuild-warning');
      expect(!!w).toBe(shown);
      if (w) expect(w.textContent?.trim()).toBe('Saving rebuilds this index from scratch.');
    }
  });

  it('switching entryName re-seeds rows, even when both maps are empty, and clears a duplicate', async () => {
    const { el } = await mount({ index: 'a' });
    el.entryName = 'a';
    await el.updateComplete;
    q(el, 'add-field')!.click();
    await el.updateComplete;
    expect(qa(el, 'field-row')).toHaveLength(1);
    el.entry = { index: 'b' };
    el.entryName = 'b';
    await el.updateComplete;
    expect(qa(el, 'field-row')).toHaveLength(0);

    q(el, 'add-field')!.click();
    q(el, 'add-field')!.click();
    await el.updateComplete;
    await pick(el, q(qa(el, 'field-row')[0], 'field-name')!, 'x');
    await pick(el, q(qa(el, 'field-row')[1], 'field-name')!, 'x');
    expect(qa(el, 'field-row')[1].hasAttribute('data-invalid')).toBe(true);
    expect(q(el, 'duplicate-fields')).not.toBeNull();
    el.entry = { index: 'c' };
    el.entryName = 'c';
    await el.updateComplete;
    expect(qa(el, 'field-row')).toHaveLength(0);
    expect(q(el, 'duplicate-fields')).toBeNull();
    q(el, 'add-field')!.click();
    await el.updateComplete;
    expect(qa(el, 'field-row')[0].hasAttribute('data-invalid')).toBe(false);
  });

  it('an echo of the emitted map for the same entryName keeps the rows (including a blank row)', async () => {
    const { el, events } = await mount({ index: 'a', field_analyzers: { x: 'german' } });
    el.entryName = 'a';
    await el.updateComplete;
    await pick(el, q(qa(el, 'field-row')[0], 'field-analyzer')!, 'french');
    expect(events).toEqual([{ field_analyzers: { x: 'french' } }]);
    q(el, 'add-field')!.click();
    await el.updateComplete;
    el.entry = { index: 'a', field_analyzers: { x: 'french' } };
    await el.updateComplete;
    expect(qa(el, 'field-row')).toHaveLength(2);
  });

  it("names every control through WA's label attribute, and the remove button through its icon", async () => {
    // WA 3 names its inner combobox/input from the `label` slot only; a host aria-label is not
    // forwarded, and an icon-only button is named by the icon's own label.
    const { el } = await mount({ index: 'x', field_analyzers: { title: 'german' } });
    q(el, 'add-field')!.click();
    await el.updateComplete;
    const label = (c: Element) => c.getAttribute('label');
    expect(label(q(el, 'default-analyzer')!)).toBe('Default analyzer');
    expect(label(q(el, 'lucene-version')!)).toBe('Lucene version');
    const rows = qa(el, 'field-row');
    expect(label(q(rows[0], 'field-name')!)).toBe('Field name');
    expect(label(q(rows[0], 'field-analyzer')!)).toBe('Analyzer for title');
    expect(label(q(rows[1], 'field-name')!)).toBe('Field name');
    expect(label(q(rows[1], 'field-analyzer')!)).toBe('Analyzer');
    const removeIcon = (row: Element) => q(row, 'remove-field')!.querySelector('wa-icon')!;
    expect(label(removeIcon(rows[0]))).toBe('Remove field analyzer for title');
    expect(label(removeIcon(rows[1]))).toBe('Remove field analyzer');
    expect(root(el).querySelectorAll('[aria-label]')).toHaveLength(0);
  });

  it('hides the visible grid labels that duplicate a control label from screen readers, not the group heading', async () => {
    const { el } = await mount({ index: 'x' });
    const gridLabel = (text: string) =>
      [...root(el).querySelectorAll('.label')].find((l) => l.textContent?.trim() === text)!;
    expect(gridLabel('Default analyzer').getAttribute('aria-hidden')).toBe('true');
    expect(gridLabel('Lucene version').getAttribute('aria-hidden')).toBe('true');
    expect(gridLabel('Field analyzers').hasAttribute('aria-hidden')).toBe(false);
    // The controls keep their own names.
    expect(q(el, 'default-analyzer')!.getAttribute('label')).toBe('Default analyzer');
    expect(q(el, 'lucene-version')!.getAttribute('label')).toBe('Lucene version');
  });

  it('no rebuild warning without savedEntry', async () => {
    const { el } = await mount({ index: 'x', lucene_version: 10 });
    expect(q(el, 'lucene-rebuild-warning')).toBeNull();
  });

  it('readOnly disables every control and hides add and remove', async () => {
    const { el } = await mount({ index: 'x', field_analyzers: { a: 'german' } }, { readOnly: true });
    expect(q(el, 'default-analyzer')!.hasAttribute('disabled')).toBe(true);
    expect(q(el, 'lucene-version')!.hasAttribute('disabled')).toBe(true);
    expect(q(el, 'field-name')!.hasAttribute('disabled')).toBe(true);
    expect(q(el, 'field-analyzer')!.hasAttribute('disabled')).toBe(true);
    expect(q(el, 'add-field')).toBeNull();
    expect(q(el, 'remove-field')).toBeNull();
  });

  it('an unlisted default analyzer, field analyzer or lucene_version is shown as selected and nothing is emitted on render', async () => {
    const { el, events } = await mount({
      index: 'x',
      default_analyzer: 'my_custom',
      field_analyzers: { a: 'my_custom' },
      lucene_version: 11,
    });
    const da = q(el, 'default-analyzer')!;
    expect(da.value).toBe('my_custom');
    expect(optionValues(da)).toContain('my_custom');
    const fa = q(el, 'field-analyzer')!;
    expect(fa.value).toBe('my_custom');
    expect(optionValues(fa)).toContain('my_custom');
    const lv = q(el, 'lucene-version')!;
    expect(lv.value).toBe('11');
    expect(optionValues(lv)).toContain('11');
    expect(events).toEqual([]);
  });
});

describe('applyNouveauSettings', () => {
  it('null deletes, undefined keeps, values set, other keys kept, input not changed', () => {
    const entry = Object.freeze({
      index: 'f',
      default_analyzer: 'german',
      field_analyzers: Object.freeze({ a: 'english' }),
      lucene_version: 9,
      custom: { keep: 1 },
    });
    const out = applyNouveauSettings(entry, { default_analyzer: null, lucene_version: 10 });
    expect(out).toEqual({ index: 'f', field_analyzers: { a: 'english' }, lucene_version: 10, custom: { keep: 1 } });
    expect('default_analyzer' in out).toBe(false);
    expect(out).not.toBe(entry);
    const out2 = applyNouveauSettings(entry, { field_analyzers: null });
    expect('field_analyzers' in out2).toBe(false);
    expect(out2.default_analyzer).toBe('german');
    const out3 = applyNouveauSettings(entry, { field_analyzers: { b: 'french' } });
    expect(out3.field_analyzers).toEqual({ b: 'french' });
    expect(entry.field_analyzers).toEqual({ a: 'english' });
    expect(applyNouveauSettings(entry, {})).toEqual(entry);
  });
});
