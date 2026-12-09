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
 * Drift guard for the operator docs of `nav-config.json` (#102).
 *
 * Operators copy ids out of the table in `docs/customizing-navigation.md` into a file the app
 * never rebuilds. If the table and the code disagree, a copied id is silently ignored (one
 * "unknown item id" warning in a console nobody watches), so the table is checked against the
 * code rather than trusted.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PLUGIN_REGISTRY } from '../src/plugin-registry';
import { CORE_NAV_ITEMS } from '../src/nav-items';

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');

/** One row of the id table: `` | `id` | Default label | Default order | ``. */
const ID_ROW = /^\|\s*`([a-z-]+)`\s*\|\s*([^|]+?)\s*\|\s*(\d+)\s*\|\s*$/gm;

describe('docs/customizing-navigation.md', () => {
  it('the id table lists exactly the code\'s items', () => {
    const page = read('docs/customizing-navigation.md');
    const documented = [...page.matchAll(ID_ROW)].map(([, id, label, order]) => ({
      id,
      label,
      order: Number(order),
    }));

    const code = [...PLUGIN_REGISTRY.flatMap((r) => r.manifest.nav_items), ...CORE_NAV_ITEMS]
      .sort((a, b) => a.order - b.order)
      .map(({ id, label, order }) => ({ id, label, order }));

    expect(documented).toEqual(code);
  });

  it('README.md and docs/install.md link to it', () => {
    for (const file of ['README.md', 'docs/install.md']) {
      expect(read(file).includes('customizing-navigation.md'), `${file} links to the page`).toBe(true);
    }
  });
});
