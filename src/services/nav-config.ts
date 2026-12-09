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

import type { NavItem, ResolvedNavItem } from '../types/plugin.js';

/** The only `version` of the `nav-config.json` format so far. */
const FORMAT_VERSION = 1;
const TOP_LEVEL_KEYS = new Set(['version', 'items']);

export interface NavConfigResult {
  /** Every default item, customised and sorted; disabled items stay in, flagged. */
  items: ResolvedNavItem[];
  /** One line per part of the file that could not be used, unprefixed. */
  warnings: string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Applies one item's overrides in place, field by field: a bad field is reported and skipped,
 * and the good fields beside it still apply.
 */
function applyEntry(item: ResolvedNavItem, entry: Record<string, unknown>, warnings: string[]) {
  const where = `item "${item.id}"`;
  for (const [key, value] of Object.entries(entry)) {
    switch (key) {
      case 'label':
        if (typeof value === 'string' && value.trim() !== '') item.label = value;
        else warnings.push(`${where}: "label" must be a non-empty string; keeping "${item.label}".`);
        break;
      case 'order':
        if (typeof value === 'number' && Number.isFinite(value)) item.order = value;
        else warnings.push(`${where}: "order" must be a number; keeping ${item.order}.`);
        break;
      case 'disabled':
        if (typeof value === 'boolean') item.disabled = value;
        else warnings.push(`${where}: "disabled" must be true or false; ignored.`);
        break;
      default:
        warnings.push(`${where}: unknown key "${key}" ignored.`);
    }
  }
}

/**
 * Merges a parsed `nav-config.json` over the default nav items (#102). Pure: no DOM, no network,
 * no logging — the caller reports the warnings.
 *
 * Nothing here throws and nothing is all-or-nothing beyond what has to be: a file that is not an
 * object, has the wrong `version` or a non-object `items` is ignored whole; past that, each item
 * and each field stands or falls on its own.
 *
 * @param defaults - every nav item the app knows, in any order; never mutated
 * @param config - the parsed file, or `undefined` when there is no usable file (the loader has
 *   already said why, so that case is silent)
 */
export function applyNavConfig(defaults: readonly NavItem[], config: unknown): NavConfigResult {
  // Built-in order first; the final sort is stable, so items whose order ties keep this order.
  const items: ResolvedNavItem[] = [...defaults]
    .sort((a, b) => a.order - b.order)
    .map((d) => ({ ...d, disabled: false }));
  const warnings: string[] = [];
  const result = () => ({ items: items.sort((a, b) => a.order - b.order), warnings });

  if (config === undefined) return result();
  if (!isPlainObject(config)) {
    warnings.push('the file must contain a JSON object. Using the default menu.');
    return result();
  }
  if (config.version !== FORMAT_VERSION) {
    const got = config.version === undefined ? 'nothing' : JSON.stringify(config.version);
    warnings.push(`"version" must be ${FORMAT_VERSION}, got ${got}. Ignoring the file.`);
    return result();
  }
  for (const key of Object.keys(config)) {
    if (!TOP_LEVEL_KEYS.has(key)) warnings.push(`unknown key "${key}" ignored.`);
  }
  if (config.items === undefined) return result();
  if (!isPlainObject(config.items)) {
    warnings.push('"items" must be an object. Using the default menu.');
    return result();
  }

  // A Map, not `obj[id]`: ids come from the file, and "__proto__" must be just another unknown id.
  const byId = new Map(items.map((i) => [i.id, i]));
  for (const [id, entry] of Object.entries(config.items)) {
    const item = byId.get(id);
    if (!item) warnings.push(`unknown item id "${id}" ignored.`);
    else if (!isPlainObject(entry)) warnings.push(`item "${id}" must be an object; ignored.`);
    else applyEntry(item, entry, warnings);
  }
  return result();
}
