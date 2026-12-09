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
 * `nav-config.json` lets an operator rename, reorder and hide nav items without a rebuild (#102).
 *
 * The file is hand-edited and never validated before it ships, so the bar here is that no input
 * can stop the app or silently lose the defaults: whatever can't be used is reported and skipped,
 * and everything else still applies.
 */

import { describe, it, expect } from 'vitest';
import type { NavItem } from '../src/types/plugin';
import { applyNavConfig } from '../src/services/nav-config';

// Deliberately not in order: the merge owns the sort.
const DEFAULTS: NavItem[] = [
  { id: 'design-docs', label: 'Design Docs', path: '/design-docs/$all', icon: 'pen-nib', order: 8 },
  { id: 'replication', label: 'Replication', path: '/replications/$all', icon: 'rotate', order: 30 },
  { id: 'topology', label: 'Topology', path: '/topology', icon: 'circle-nodes', order: 1 },
  { id: 'databases', label: 'Databases', path: '/databases/$all', icon: 'database', order: 2 },
];
const DEFAULT_IDS = ['topology', 'databases', 'design-docs', 'replication'];

type Result = ReturnType<typeof applyNavConfig>;
const ids = (r: Result) => r.items.map((i) => i.id);
const item = (r: Result, id: string) => r.items.find((i) => i.id === id)!;
const withItems = (items: unknown) => applyNavConfig(DEFAULTS, { version: 1, items });

describe('applyNavConfig', () => {
  describe('no customisation', () => {
    it('returns the defaults sorted by order, none disabled, without warnings, when there is no usable file', () => {
      const r = applyNavConfig(DEFAULTS, undefined);
      expect(ids(r)).toEqual(DEFAULT_IDS);
      expect(r.items.every((i) => i.disabled === false)).toBe(true);
      expect(r.warnings).toEqual([]);
    });

    it.each([
      ['empty items', { version: 1, items: {} }],
      ['no items key', { version: 1 }],
    ])('changes nothing and warns about nothing for %s', (_name, config) => {
      const r = applyNavConfig(DEFAULTS, config);
      expect(ids(r)).toEqual(DEFAULT_IDS);
      expect(r.items.map((i) => i.label)).toEqual(['Topology', 'Databases', 'Design Docs', 'Replication']);
      expect(r.warnings).toEqual([]);
    });

    it('does not mutate the defaults it is given', () => {
      const before = structuredClone(DEFAULTS);
      withItems({ topology: { label: 'Map', order: 99, disabled: true } });
      expect(DEFAULTS).toEqual(before);
    });
  });

  describe('applying fields', () => {
    it('applies a label and leaves the other labels alone', () => {
      const r = withItems({ 'design-docs': { label: 'Functions' } });
      expect(item(r, 'design-docs').label).toBe('Functions');
      expect(item(r, 'databases').label).toBe('Databases');
      expect(r.warnings).toEqual([]);
    });

    it('applies an order, so an item can move to the top', () => {
      const r = withItems({ replication: { order: 0 } });
      expect(ids(r)[0]).toBe('replication');
    });

    it('keeps the built-in order between items whose order ties', () => {
      const r = withItems({ replication: { order: 2 } });
      expect(ids(r)).toEqual(['topology', 'databases', 'replication', 'design-docs']);
    });

    it('keeps a disabled item in the list, flagged, so its label can still title its page', () => {
      const r = withItems({ topology: { disabled: true } });
      expect(item(r, 'topology').disabled).toBe(true);
      expect(item(r, 'databases').disabled).toBe(false);
      expect(ids(r)).toEqual(DEFAULT_IDS);
    });
  });

  describe('rejecting the whole file', () => {
    it.each([2, '1', undefined])('ignores the file when version is %j', (version) => {
      const r = applyNavConfig(DEFAULTS, { version, items: { topology: { label: 'Map' } } });
      expect(item(r, 'topology').label).toBe('Topology');
      expect(r.warnings).toHaveLength(1);
      expect(r.warnings[0]).toMatch(/"version" must be 1/);
    });

    it.each([null, [], 'text', 42])('uses the defaults when the file holds %j instead of an object', (config) => {
      const r = applyNavConfig(DEFAULTS, config);
      expect(ids(r)).toEqual(DEFAULT_IDS);
      expect(r.warnings).toHaveLength(1);
      expect(r.warnings[0]).toMatch(/must contain a JSON object/);
    });

    it('uses the defaults when items is not an object', () => {
      const r = withItems([]);
      expect(ids(r)).toEqual(DEFAULT_IDS);
      expect(r.warnings).toHaveLength(1);
      expect(r.warnings[0]).toMatch(/"items" must be an object/);
    });
  });

  describe('rejecting parts of the file', () => {
    it('warns about unknown ids, __proto__ included, without touching Object.prototype', () => {
      const config = JSON.parse('{"version":1,"items":{"nope":{},"__proto__":{"label":"x"}}}');
      const r = applyNavConfig(DEFAULTS, config);
      expect(r.warnings).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/unknown item id "nope"/),
          expect.stringMatching(/unknown item id "__proto__"/),
        ]),
      );
      expect(({} as Record<string, unknown>).label).toBeUndefined();
      expect(ids(r)).toEqual(DEFAULT_IDS);
    });

    it('drops a blank label but still applies a valid order in the same item', () => {
      const r = withItems({ databases: { label: '', order: 5 } });
      expect(item(r, 'databases').label).toBe('Databases');
      expect(item(r, 'databases').order).toBe(5);
      expect(r.warnings).toEqual([expect.stringMatching(/item "databases": "label" must be a non-empty string/)]);
    });

    it('drops a whitespace-only label', () => {
      const r = withItems({ databases: { label: '   ' } });
      expect(item(r, 'databases').label).toBe('Databases');
      expect(r.warnings).toEqual([expect.stringMatching(/"label" must be a non-empty string/)]);
    });

    it('drops an order written as a string', () => {
      const r = withItems({ databases: { order: '3' } });
      expect(item(r, 'databases').order).toBe(2);
      expect(r.warnings).toEqual([expect.stringMatching(/item "databases": "order" must be a number/)]);
    });

    it('drops a disabled that is not a boolean', () => {
      const r = withItems({ databases: { disabled: 'yes' } });
      expect(item(r, 'databases').disabled).toBe(false);
      expect(r.warnings).toEqual([expect.stringMatching(/item "databases": "disabled" must be true or false/)]);
    });

    it('skips an entry that is not an object', () => {
      const r = withItems({ databases: 'x' });
      expect(item(r, 'databases').label).toBe('Databases');
      expect(r.warnings).toEqual([expect.stringMatching(/item "databases" must be an object/)]);
    });

    it('warns about an unknown top-level key and still applies the items', () => {
      const r = applyNavConfig(DEFAULTS, { version: 1, items: { topology: { label: 'Map' } }, extra: 1 });
      expect(item(r, 'topology').label).toBe('Map');
      expect(r.warnings).toEqual([expect.stringMatching(/unknown key "extra"/)]);
    });

    it('warns about an unknown key inside an item and still applies its known keys', () => {
      const r = withItems({ databases: { icon: 'x', label: 'DBs' } });
      expect(item(r, 'databases').label).toBe('DBs');
      expect(r.warnings).toEqual([expect.stringMatching(/item "databases": unknown key "icon"/)]);
    });
  });
});
