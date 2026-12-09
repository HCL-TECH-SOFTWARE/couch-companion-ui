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
 * Every nav item carries a stable `id` that `nav-config.json` keys on (#102).
 *
 * Operators write these ids into a file the app never rebuilds, so an id is a public contract:
 * renaming or duplicating one silently breaks every deployment that customised it. This pins the
 * full set — plugin items and the core items alike — to the table in #102.
 */

import { describe, it, expect } from 'vitest';
import { PLUGIN_REGISTRY } from '../src/plugin-registry';
import { CORE_NAV_ITEMS } from '../src/nav-items';

const all = [...PLUGIN_REGISTRY.flatMap((r) => r.manifest.nav_items), ...CORE_NAV_ITEMS];

describe('nav item ids', () => {
  it('every nav item has a unique, non-empty id', () => {
    const ids = all.map((i) => i.id);
    expect(ids.every((id) => typeof id === 'string' && id.length > 0)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('ids, labels and orders match the table in #102', () => {
    const rows = [...all]
      .sort((a, b) => a.order - b.order)
      .map(({ id, label, order }) => ({ id, label, order }));
    expect(rows).toEqual([
      { id: 'topology', label: 'Topology', order: 1 },
      { id: 'databases', label: 'Databases', order: 2 },
      { id: 'setup', label: 'Setup', order: 4 },
      { id: 'active-tasks', label: 'Active Tasks', order: 5 },
      { id: 'configuration', label: 'Configuration', order: 6 },
      { id: 'design-docs', label: 'Design Docs', order: 8 },
      { id: 'version-control', label: 'Version Control', order: 9 },
      { id: 'replication', label: 'Replication', order: 30 },
      { id: 'identity-providers', label: 'Identity Providers', order: 35 },
      { id: 'users', label: 'Users', order: 36 },
      { id: 'banners', label: 'Banners', order: 38 },
    ]);
  });
});
