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
 * The design-doc function sections (views, nouveau, filters, lists, shows, updates, validate) as one table,
 * plus pure, immutable helpers over a design document.
 *
 * Every helper returns a new `Ddoc` and never touches its input; unknown keys (`options`, extra
 * view keys, analyzers on a Nouveau index, ...) survive. Function names are user data, so key checks use
 * `Object.hasOwn` and sections are rebuilt with spread / `Object.fromEntries` (which define own
 * properties) rather than `out[k] = v` — names like `constructor` or `__proto__` stay ordinary.
 */

import type { NouveauState } from '../../services/nouveau-service.js';

export type CodeField = 'map' | 'reduce' | 'index';
export type SectionId = 'views' | 'nouveau' | 'filters' | 'lists' | 'shows' | 'updates' | 'validate';
export type DdocView = { map: string; reduce?: string; [key: string]: unknown };
export type Ddoc = {
  _id?: string;
  _rev?: string;
  views?: Record<string, DdocView>;
  nouveau?: Record<string, DdocEntry>;
  filters?: Record<string, string>;
  lists?: Record<string, string>;
  shows?: Record<string, string>;
  updates?: Record<string, string>;
  validate_doc_update?: string;
  [key: string]: unknown;
};
export type DdocEntry = Record<string, unknown>;

/** How a section stores its functions. */
export type SectionShape =
  | { kind: 'code' } // ddoc[key][name] is the source string
  | { kind: 'object'; codeFields: readonly CodeField[]; defaultField: CodeField } // ddoc[key][name] is an object
  | { kind: 'single' }; // ddoc[key] is the source; the entry name is ddocKey

/** What the add menu can know about the server; `'checking'` means availability is still being determined. */
export type SectionCaps = { nouveau: NouveauState | 'checking' };

/** The starter `index` function for a new Nouveau index. */
export const NOUVEAU_INDEX_STUB =
  "function (doc) {\n  if (typeof doc.title === 'string') {\n    index('text', 'default', doc.title, { store: true });\n  }\n}";

export interface SectionSpec {
  readonly id: SectionId;
  readonly ddocKey: string;
  readonly header: string;
  readonly shape: SectionShape;
  /** Present only for sections the user may add to; `stub()` builds a fresh new entry each call. */
  readonly add?: {
    readonly menuLabel: string;
    readonly baseName: string;
    readonly stub: () => string | DdocEntry;
    /** When present and false, the menu omits this row. */
    readonly when?: (caps: SectionCaps) => boolean;
    /** Secondary menu text for the row, if any. */
    readonly hint?: (caps: SectionCaps) => string | undefined;
  };
}

/** The sections in display order. */
export const SECTIONS: readonly SectionSpec[] = [
  {
    id: 'views',
    ddocKey: 'views',
    header: 'VIEWS',
    shape: { kind: 'object', codeFields: ['map', 'reduce'], defaultField: 'map' },
    add: {
      menuLabel: 'View',
      baseName: 'new_view',
      stub: () => ({ map: 'function(doc) {\n  emit(doc._id, null);\n}' })
    }
  },
  {
    id: 'nouveau',
    ddocKey: 'nouveau',
    header: 'NOUVEAU',
    shape: { kind: 'object', codeFields: ['index'], defaultField: 'index' },
    add: {
      menuLabel: 'Nouveau index',
      baseName: 'new_index',
      stub: () => ({ index: NOUVEAU_INDEX_STUB, lucene_version: 10 }),
      when: ({ nouveau }) => nouveau === 'available' || nouveau === 'unreachable' || nouveau === 'unknown',
      hint: ({ nouveau }) =>
        nouveau === 'unknown'
          ? "Couldn't confirm Nouveau is enabled"
          : nouveau === 'unreachable'
            ? 'Nouveau server unreachable'
            : undefined
    }
  },
  {
    id: 'filters',
    ddocKey: 'filters',
    header: 'FILTERS',
    shape: { kind: 'code' },
    add: { menuLabel: 'Filter', baseName: 'new_filter', stub: () => 'function(doc, req) {\n  return true;\n}' }
  },
  { id: 'lists', ddocKey: 'lists', header: 'LISTS', shape: { kind: 'code' } },
  { id: 'shows', ddocKey: 'shows', header: 'SHOWS', shape: { kind: 'code' } },
  {
    id: 'updates',
    ddocKey: 'updates',
    header: 'UPDATES',
    shape: { kind: 'code' },
    add: {
      menuLabel: 'Update',
      baseName: 'new_update',
      stub: () => "function(doc, req) {\n  // modify doc\n  return [doc, 'ok'];\n}"
    }
  },
  {
    id: 'validate',
    ddocKey: 'validate_doc_update',
    header: 'VALIDATE',
    shape: { kind: 'single' },
    add: {
      menuLabel: 'Validate',
      baseName: 'validate_doc_update',
      stub: () => "function(newDoc, oldDoc, userCtx) {\n  // throw { forbidden: 'message' };\n}"
    }
  }
];

/** The rows offered by the add menu for the given capabilities, in table order. */
export function addableSections(caps: SectionCaps): SectionSpec[] {
  return SECTIONS.filter((s) => s.add && (s.add.when?.(caps) ?? true));
}

/** The spec for a section id. */
export function sectionSpec(id: SectionId): SectionSpec {
  const spec = SECTIONS.find((s) => s.id === id);
  if (!spec) throw new Error(`Unknown section: ${id}`);
  return spec;
}

/** The field edited by default for an `object` section (`map` for views); `undefined` otherwise. */
export function defaultField(id: SectionId): CodeField | undefined {
  const { shape } = sectionSpec(id);
  return shape.kind === 'object' ? shape.defaultField : undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The section's name → entry map, or `undefined` when the ddoc holds anything else under that key. */
function sectionMap(ddoc: Ddoc, spec: SectionSpec): Record<string, unknown> | undefined {
  const value = ddoc[spec.ddocKey];
  return isPlainObject(value) ? value : undefined;
}

/** Sections that currently hold functions, in display order, with their function names. */
export function listSections(ddoc: Ddoc): Array<{ section: SectionId; label: string; fns: string[] }> {
  const out: Array<{ section: SectionId; label: string; fns: string[] }> = [];
  for (const spec of SECTIONS) {
    const fns = spec.shape.kind === 'single' ? singleNames(ddoc, spec) : Object.keys(sectionMap(ddoc, spec) ?? {});
    if (fns.length) out.push({ section: spec.id, label: spec.header, fns });
  }
  return out;
}

function singleNames(ddoc: Ddoc, spec: SectionSpec): string[] {
  return ddoc[spec.ddocKey] ? [spec.ddocKey] : [];
}

/** Source of one function; `field` defaults to the section's default. Anything not a string gives `''`. */
export function readSource(ddoc: Ddoc, section: SectionId, name: string, field?: CodeField): string {
  const spec = sectionSpec(section);
  let value: unknown;
  if (spec.shape.kind === 'single') {
    value = ddoc[spec.ddocKey];
  } else {
    const entry = ownEntry(sectionMap(ddoc, spec), name);
    value = spec.shape.kind === 'object' ? objectField(entry, field ?? spec.shape.defaultField) : entry;
  }
  return typeof value === 'string' ? value : '';
}

function ownEntry(map: Record<string, unknown> | undefined, name: string): unknown {
  return map && Object.hasOwn(map, name) ? map[name] : undefined;
}

function objectField(entry: unknown, field: CodeField): unknown {
  return isPlainObject(entry) && Object.hasOwn(entry, field) ? entry[field] : undefined;
}

/** Replaces one entry of a map section, keeping its position (or appending if new). */
function withEntry(ddoc: Ddoc, spec: SectionSpec, name: string, entry: unknown): Ddoc {
  return { ...ddoc, [spec.ddocKey]: { ...sectionMap(ddoc, spec), [name]: entry } };
}

/**
 * Applies `update` to an `object` entry (views). `update` receives a deep copy (`structuredClone`) — a missing or
 * non-object entry arrives as `{ [defaultField]: '' }` — so it may change it freely, nested values
 * included, without touching the input. Other shapes throw.
 */
export function updateEntry(
  ddoc: Ddoc,
  section: SectionId,
  name: string,
  update: (entry: DdocEntry) => DdocEntry
): Ddoc {
  const spec = sectionSpec(section);
  if (spec.shape.kind !== 'object') throw new Error(`updateEntry: ${section} entries are not objects`);
  const current = ownEntry(sectionMap(ddoc, spec), name);
  const entry: DdocEntry = isPlainObject(current) ? structuredClone(current) : { [spec.shape.defaultField]: '' };
  return withEntry(ddoc, spec, name, update(entry));
}

/** Writes one function's source; for `object` shapes only `field` (default: the section's) changes. */
export function writeSource(ddoc: Ddoc, section: SectionId, name: string, src: string, field?: CodeField): Ddoc {
  const spec = sectionSpec(section);
  if (spec.shape.kind === 'single') return { ...ddoc, [spec.ddocKey]: src };
  if (spec.shape.kind === 'code') return withEntry(ddoc, spec, name, src);
  const target = field ?? spec.shape.defaultField;
  return updateEntry(ddoc, section, name, (entry) => ({ ...entry, [target]: src }));
}

/**
 * Adds a fresh stub under the section's default name, de-duplicated as `_1`, `_2`, ….
 * Returns `null` when a `single` section already has a value; throws for sections without `add`.
 */
export function addEntry(ddoc: Ddoc, section: SectionId): { ddoc: Ddoc; name: string } | null {
  const spec = sectionSpec(section);
  if (!spec.add) throw new Error(`addEntry: ${section} entries cannot be added`);
  if (spec.shape.kind === 'single') {
    if (ddoc[spec.ddocKey]) return null;
    return { ddoc: { ...ddoc, [spec.ddocKey]: spec.add.stub() }, name: spec.ddocKey };
  }
  const existing = sectionMap(ddoc, spec) ?? {};
  let name = spec.add.baseName;
  for (let i = 1; Object.hasOwn(existing, name); i++) name = `${spec.add.baseName}_${i}`;
  return { ddoc: withEntry(ddoc, spec, name, spec.add.stub()), name };
}

export type RenameResult = { ok: true; ddoc: Ddoc } | { ok: false; reason: 'single' | 'exists' | 'missing' };

/**
 * Renames a function in place (same order). Refuses `single` sections, unknown `from` and an occupied `to`.
 * Renaming to the same name returns `{ ok: false, reason: 'exists' }`, so callers must treat an
 * unchanged name as a no-op before calling this.
 */
export function renameEntry(ddoc: Ddoc, section: SectionId, from: string, to: string): RenameResult {
  const spec = sectionSpec(section);
  if (spec.shape.kind === 'single') return { ok: false, reason: 'single' };
  const map = sectionMap(ddoc, spec) ?? {};
  if (!Object.hasOwn(map, from)) return { ok: false, reason: 'missing' };
  if (Object.hasOwn(map, to)) return { ok: false, reason: 'exists' };
  const renamed = Object.entries(map).map(([k, v]) => [k === from ? to : k, v] as const);
  return { ok: true, ddoc: { ...ddoc, [spec.ddocKey]: Object.fromEntries(renamed) } };
}

/** Removes a function; a section left empty is removed too, and `single` sections drop their key. */
export function deleteEntry(ddoc: Ddoc, section: SectionId, name: string): Ddoc {
  const spec = sectionSpec(section);
  const { [spec.ddocKey]: current, ...rest } = ddoc;
  if (spec.shape.kind === 'single') return rest;
  if (!isPlainObject(current)) return { ...ddoc };
  const kept = Object.entries(current).filter(([k]) => k !== name);
  return kept.length ? { ...ddoc, [spec.ddocKey]: Object.fromEntries(kept) } : rest;
}
