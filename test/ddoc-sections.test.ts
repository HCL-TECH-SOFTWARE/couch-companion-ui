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

import { describe, it, expect } from 'vitest';
import {
  SECTIONS,
  NOUVEAU_INDEX_STUB,
  addableSections,
  sectionSpec,
  defaultField,
  listSections,
  readSource,
  writeSource,
  updateEntry,
  addEntry,
  renameEntry,
  deleteEntry,
  type Ddoc,
  type SectionCaps,
  type SectionId
} from '../src/plugins/design-mgmt/ddoc-sections.js';

/** Freezes recursively, so any write to an input throws (tests run as ES modules: strict mode). */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

const VIEW_STUB = { map: 'function(doc) {\n  emit(doc._id, null);\n}' };
const FILTER_STUB = 'function(doc, req) {\n  return true;\n}';
const UPDATE_STUB = "function(doc, req) {\n  // modify doc\n  return [doc, 'ok'];\n}";
const VALIDATE_STUB = "function(newDoc, oldDoc, userCtx) {\n  // throw { forbidden: 'message' };\n}";

function fullDdoc(): Ddoc {
  return {
    _id: '_design/app',
    _rev: '1-a',
    views: { v1: { map: 'm1', reduce: '_sum', extra: 1 }, v2: { map: 'm2' } },
    filters: { a: 'A', b: 'B', c: 'C' },
    lists: { l1: 'L1' },
    shows: { s1: 'S1' },
    updates: { u1: 'U1' },
    validate_doc_update: 'V',
    nouveau: { idx: { index: 'x' } },
    options: { partitioned: false }
  };
}

describe('SECTIONS', () => {
  it('lists ids in display order with their headers', () => {
    expect(SECTIONS.map((s) => [s.id, s.header])).toEqual([
      ['views', 'VIEWS'],
      ['nouveau', 'NOUVEAU'],
      ['filters', 'FILTERS'],
      ['lists', 'LISTS'],
      ['shows', 'SHOWS'],
      ['updates', 'UPDATES'],
      ['validate', 'VALIDATE']
    ]);
  });

  it('only View, Nouveau index, Filter, Update, Validate are addable, in that order', () => {
    expect(SECTIONS.filter((s) => s.add).map((s) => s.add?.menuLabel)).toEqual([
      'View',
      'Nouveau index',
      'Filter',
      'Update',
      'Validate'
    ]);
  });

  it('describes shapes, default names and byte-exact stubs', () => {
    expect(sectionSpec('views').shape).toEqual({ kind: 'object', codeFields: ['map', 'reduce'], defaultField: 'map' });
    expect(sectionSpec('validate').ddocKey).toBe('validate_doc_update');
    expect(sectionSpec('validate').shape).toEqual({ kind: 'single' });
    expect(sectionSpec('views').add?.baseName).toBe('new_view');
    expect(sectionSpec('filters').add?.baseName).toBe('new_filter');
    expect(sectionSpec('updates').add?.baseName).toBe('new_update');
    expect(sectionSpec('validate').add?.baseName).toBe('validate_doc_update');
    expect(sectionSpec('views').add?.stub()).toEqual(VIEW_STUB);
    expect(sectionSpec('filters').add?.stub()).toBe(FILTER_STUB);
    expect(sectionSpec('updates').add?.stub()).toBe(UPDATE_STUB);
    expect(sectionSpec('validate').add?.stub()).toBe(VALIDATE_STUB);
  });

  it('nouveau row shape, header, label and base name', () => {
    const spec = sectionSpec('nouveau');
    expect(spec.ddocKey).toBe('nouveau');
    expect(spec.header).toBe('NOUVEAU');
    expect(spec.shape).toEqual({ kind: 'object', codeFields: ['index'], defaultField: 'index' });
    expect(spec.add?.menuLabel).toBe('Nouveau index');
    expect(spec.add?.baseName).toBe('new_index');
    expect(defaultField('nouveau')).toBe('index');
  });

  it('nouveau stub is the guarded function with lucene_version 10, fresh each call', () => {
    const expected =
      "function (doc) {\n  if (typeof doc.title === 'string') {\n    index('text', 'default', doc.title, { store: true });\n  }\n}";
    expect(NOUVEAU_INDEX_STUB).toBe(expected);
    const a = sectionSpec('nouveau').add?.stub();
    const b = sectionSpec('nouveau').add?.stub();
    expect(a).toEqual({ index: expected, lucene_version: 10 });
    expect(a).not.toBe(b);
  });

  it('addableSections per state', () => {
    const ids = (nouveau: SectionCaps['nouveau']) => addableSections({ nouveau }).map((s) => s.id);
    const withNouveau = ['views', 'nouveau', 'filters', 'updates', 'validate'];
    const without = ['views', 'filters', 'updates', 'validate'];
    expect(ids('available')).toEqual(withNouveau);
    expect(ids('unreachable')).toEqual(withNouveau);
    expect(ids('unknown')).toEqual(withNouveau);
    expect(ids('disabled')).toEqual(without);
    expect(ids('checking')).toEqual(without);
  });

  it('hint per state', () => {
    const hint = sectionSpec('nouveau').add?.hint;
    expect(hint?.({ nouveau: 'unknown' })).toBe("Couldn't confirm Nouveau is enabled");
    expect(hint?.({ nouveau: 'unreachable' })).toBe('Nouveau server unreachable');
    expect(hint?.({ nouveau: 'available' })).toBeUndefined();
    expect(hint?.({ nouveau: 'disabled' })).toBeUndefined();
    expect(hint?.({ nouveau: 'checking' })).toBeUndefined();
  });

  it('defaultField is only defined for object shapes', () => {
    expect(defaultField('views')).toBe('map');
    expect(defaultField('filters')).toBeUndefined();
    expect(defaultField('validate')).toBeUndefined();
  });
});

describe('listSections', () => {
  it('hides empty sections and lists validate as validate_doc_update', () => {
    const ddoc = deepFreeze<Ddoc>({ filters: {}, lists: { a: 'A' }, validate_doc_update: 'V' });
    expect(listSections(ddoc)).toEqual([
      { section: 'lists', label: 'LISTS', fns: ['a'] },
      { section: 'validate', label: 'VALIDATE', fns: ['validate_doc_update'] }
    ]);
  });

  it('lists every section in order for a full design doc', () => {
    expect(listSections(deepFreeze(fullDdoc())).map((s) => s.section)).toEqual([
      'views',
      'nouveau',
      'filters',
      'lists',
      'shows',
      'updates',
      'validate'
    ]);
  });

  it('tolerates malformed sections', () => {
    const ddoc = deepFreeze({ views: null, filters: 'x', updates: [], lists: { a: 'A' } } as unknown as Ddoc);
    expect(listSections(ddoc)).toEqual([{ section: 'lists', label: 'LISTS', fns: ['a'] }]);
    expect(readSource({ views: 'oops' } as unknown as Ddoc, 'views', 'v')).toBe('');
  });
});

describe('readSource / writeSource', () => {
  it('reads map by default and reduce on request', () => {
    const ddoc = deepFreeze(fullDdoc());
    expect(readSource(ddoc, 'views', 'v1')).toBe('m1');
    expect(readSource(ddoc, 'views', 'v1', 'reduce')).toBe('_sum');
    expect(readSource(ddoc, 'views', 'v2', 'reduce')).toBe('');
    expect(readSource(ddoc, 'filters', 'a')).toBe('A');
    expect(readSource(ddoc, 'validate', 'validate_doc_update')).toBe('V');
    expect(readSource(ddoc, 'filters', 'missing')).toBe('');
    expect(readSource({}, 'validate', 'validate_doc_update')).toBe('');
  });

  it("writeSource on the reduce field keeps the view's other keys", () => {
    const ddoc = deepFreeze<Ddoc>({ views: { v: { map: 'm', reduce: 'r', extra: 1 } } });
    expect(writeSource(ddoc, 'views', 'v', 'R', 'reduce').views).toEqual({ v: { map: 'm', reduce: 'R', extra: 1 } });
  });

  it('writeSource on the map field keeps reduce and extras', () => {
    const ddoc = deepFreeze<Ddoc>({ views: { v: { map: 'm', reduce: 'r', extra: 1 } } });
    expect(writeSource(ddoc, 'views', 'v', 'M').views).toEqual({ v: { map: 'M', reduce: 'r', extra: 1 } });
  });

  it('writeSource keeps entry order', () => {
    const ddoc = deepFreeze(fullDdoc());
    const out = writeSource(ddoc, 'filters', 'b', 'B2');
    expect(Object.entries(out.filters ?? {})).toEqual([
      ['a', 'A'],
      ['b', 'B2'],
      ['c', 'C']
    ]);
  });

  it('writeSource on a nouveau index keeps analyzers and lucene_version', () => {
    const ddoc = deepFreeze<Ddoc>({
      nouveau: { idx: { index: 'old', analyzer: 'english', field_analyzers: { a: 'french' }, lucene_version: 9 } }
    });
    expect(writeSource(ddoc, 'nouveau', 'idx', 'new').nouveau).toEqual({
      idx: { index: 'new', analyzer: 'english', field_analyzers: { a: 'french' }, lucene_version: 9 }
    });
  });

  it('writeSource creates a missing view as {map: src}', () => {
    const out = writeSource(deepFreeze<Ddoc>({}), 'views', 'v', 'M');
    expect(out.views).toEqual({ v: { map: 'M' } });
  });

  it('writeSource writes validate_doc_update for the single section', () => {
    const out = writeSource(deepFreeze<Ddoc>({ _id: 'x' }), 'validate', 'validate_doc_update', 'V2');
    expect(out).toEqual({ _id: 'x', validate_doc_update: 'V2' });
  });
});

describe('updateEntry', () => {
  it('throws for non-object sections', () => {
    expect(() => updateEntry({}, 'filters', 'a', (e) => e)).toThrow('updateEntry: filters entries are not objects');
    expect(() => updateEntry({}, 'validate', 'x', (e) => e)).toThrow('updateEntry: validate entries are not objects');
  });

  it('passes a default entry when the entry is missing or not an object', () => {
    const seen: unknown[] = [];
    updateEntry({}, 'views', 'v', (e) => (seen.push(e), e));
    updateEntry({ views: { v: 'str' } } as unknown as Ddoc, 'views', 'v', (e) => (seen.push(e), e));
    expect(seen).toEqual([{ map: '' }, { map: '' }]);
  });

  it('updateEntry gives the callback a deep copy', () => {
    const ddoc = deepFreeze<Ddoc>({ views: { v: { map: 'm', opts: { a: 1 } } } } as unknown as Ddoc);
    const out = updateEntry(ddoc, 'views', 'v', (e) => {
      (e.opts as { a: number }).a = 2;
      return e;
    });
    expect((out.views?.v as { opts: { a: number } }).opts.a).toBe(2);
    expect((ddoc.views?.v as { opts: { a: number } }).opts.a).toBe(1);
  });
});

describe('addEntry', () => {
  it('de-dups names and returns fresh stubs', () => {
    const first = addEntry(deepFreeze<Ddoc>({}), 'views');
    const second = addEntry(first!.ddoc, 'views');
    expect(first?.name).toBe('new_view');
    expect(second?.name).toBe('new_view_1');
    expect(second?.ddoc.views?.new_view).toEqual(VIEW_STUB);
    expect(second?.ddoc.views?.new_view).not.toBe(second?.ddoc.views?.new_view_1);
  });

  it('addEntry nouveau de-dups new_index, new_index_1', () => {
    const first = addEntry(deepFreeze<Ddoc>({}), 'nouveau');
    const second = addEntry(first!.ddoc, 'nouveau');
    expect(first?.name).toBe('new_index');
    expect(second?.name).toBe('new_index_1');
    expect(second?.ddoc.nouveau?.new_index).toEqual({ index: NOUVEAU_INDEX_STUB, lucene_version: 10 });
  });

  it('adds filters and updates with their base names', () => {
    expect(addEntry({}, 'filters')?.ddoc.filters).toEqual({ new_filter: FILTER_STUB });
    expect(addEntry({}, 'updates')?.ddoc.updates).toEqual({ new_update: UPDATE_STUB });
  });

  it('adds validate_doc_update once', () => {
    const out = addEntry(deepFreeze<Ddoc>({ _id: 'x' }), 'validate');
    expect(out).toEqual({ name: 'validate_doc_update', ddoc: { _id: 'x', validate_doc_update: VALIDATE_STUB } });
  });

  it('returns null when validate_doc_update exists, and throws for lists', () => {
    expect(addEntry({ validate_doc_update: 'V' }, 'validate')).toBeNull();
    expect(() => addEntry({}, 'lists')).toThrow();
  });
});

describe('renameEntry', () => {
  it('keeps order, and refuses single, missing and existing names', () => {
    const ddoc = deepFreeze(fullDdoc());
    const ok = renameEntry(ddoc, 'filters', 'b', 'z');
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(Object.keys(ok.ddoc.filters ?? {})).toEqual(['a', 'z', 'c']);
    if (ok.ok) expect(ok.ddoc.filters?.z).toBe('B');

    expect(renameEntry(ddoc, 'validate', 'validate_doc_update', 'x')).toEqual({ ok: false, reason: 'single' });
    expect(renameEntry(ddoc, 'filters', 'nope', 'x')).toEqual({ ok: false, reason: 'missing' });
    expect(renameEntry(ddoc, 'filters', 'a', 'c')).toEqual({ ok: false, reason: 'exists' });
    expect(ddoc.filters).toEqual({ a: 'A', b: 'B', c: 'C' });
  });

  it('renames views keeping the whole entry', () => {
    const out = renameEntry(deepFreeze(fullDdoc()), 'views', 'v1', 'renamed');
    expect(out.ok && out.ddoc.views).toEqual({ renamed: { map: 'm1', reduce: '_sum', extra: 1 }, v2: { map: 'm2' } });
  });
});

describe('deleteEntry', () => {
  it('drops an emptied section and removes validate_doc_update', () => {
    const ddoc = deepFreeze(fullDdoc());
    const noLists = deleteEntry(ddoc, 'lists', 'l1');
    expect('lists' in noLists).toBe(false);
    const noValidate = deleteEntry(ddoc, 'validate', 'validate_doc_update');
    expect('validate_doc_update' in noValidate).toBe(false);
    expect(deleteEntry(ddoc, 'filters', 'b').filters).toEqual({ a: 'A', c: 'C' });
  });

  it("deleteEntry keeps the section's key position in the ddoc", () => {
    const ddoc = deepFreeze<Ddoc>({
      _id: 'x',
      views: { v: { map: 'm' } },
      filters: { a: 'A', b: 'B' },
      updates: { u: 'U' },
      validate_doc_update: 'V'
    });
    expect(Object.keys(deleteEntry(ddoc, 'filters', 'b'))).toEqual(Object.keys(ddoc));
  });
});

describe('purity', () => {
  it('helpers never change their input', () => {
    const ddoc = deepFreeze(fullDdoc());
    const ids: SectionId[] = ['views', 'filters', 'lists', 'shows', 'updates', 'validate'];
    expect(() => {
      writeSource(ddoc, 'views', 'v1', 'x', 'reduce');
      writeSource(ddoc, 'filters', 'a', 'x');
      writeSource(ddoc, 'validate', 'validate_doc_update', 'x');
      updateEntry(ddoc, 'views', 'v1', (e) => {
        delete e.reduce;
        return e;
      });
      addEntry(ddoc, 'views');
      addEntry(ddoc, 'filters');
      addEntry(ddoc, 'updates');
      renameEntry(ddoc, 'views', 'v1', 'r');
      renameEntry(ddoc, 'filters', 'a', 'r');
      ids.forEach((id) => deleteEntry(ddoc, id, id === 'validate' ? 'validate_doc_update' : listSections(ddoc).find((s) => s.section === id)!.fns[0]));
    }).not.toThrow();
    expect(ddoc).toEqual(fullDdoc());
  });

  it('updateEntry callback deleting a key does not change the live ddoc', () => {
    const ddoc = fullDdoc();
    const out = updateEntry(ddoc, 'views', 'v1', (e) => {
      delete e.reduce;
      return e;
    });
    expect(out.views?.v1).toEqual({ map: 'm1', extra: 1 });
    expect(ddoc.views?.v1.reduce).toBe('_sum');
  });

  it('keeps unknown top-level keys', () => {
    const ddoc = deepFreeze(fullDdoc());
    const results: Ddoc[] = [
      writeSource(ddoc, 'views', 'v1', 'x'),
      updateEntry(ddoc, 'views', 'v1', (e) => e),
      addEntry(ddoc, 'filters')!.ddoc,
      (renameEntry(ddoc, 'filters', 'a', 'r') as { ddoc: Ddoc }).ddoc,
      deleteEntry(ddoc, 'filters', 'a'),
      deleteEntry(ddoc, 'validate', 'validate_doc_update')
    ];
    for (const out of results) {
      expect(out.nouveau).toEqual({ idx: { index: 'x' } });
      expect(out.options).toEqual({ partitioned: false });
      expect(out._id).toBe('_design/app');
    }
  });
});

describe('prototype-named functions', () => {
  it('treats them as ordinary names', () => {
    const ddoc = deepFreeze<Ddoc>({ filters: { constructor: 'C' } });
    expect(addEntry(ddoc, 'filters')?.name).toBe('new_filter');
    const renamed = renameEntry(ddoc, 'filters', 'constructor', 'toString');
    expect(renamed.ok && Object.entries(renamed.ddoc.filters ?? {})).toEqual([['toString', 'C']]);
    expect(renameEntry({ filters: { a: 'A' } }, 'filters', 'toString', 'x')).toEqual({ ok: false, reason: 'missing' });
    expect(readSource({ filters: { a: 'A' } }, 'filters', 'constructor')).toBe('');
  });

  it('handles an own __proto__ key', () => {
    const ddoc = deepFreeze<Ddoc>({ filters: JSON.parse('{"__proto__":"P"}') });
    expect(listSections(ddoc)).toEqual([{ section: 'filters', label: 'FILTERS', fns: ['__proto__'] }]);
    const renamed = renameEntry(ddoc, 'filters', '__proto__', 'p');
    expect(renamed.ok && Object.entries(renamed.ddoc.filters ?? {})).toEqual([['p', 'P']]);
    expect('filters' in deleteEntry(ddoc, 'filters', '__proto__')).toBe(false);
  });

  it('hides an empty filters section', () => {
    expect(listSections({ filters: {} })).toEqual([]);
  });
});
