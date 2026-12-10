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
import { getLogger } from './log-service.js';

const log = getLogger('nav-config');

/** Served next to `index.html`; in the source tree it is `public/nav-config.json`. */
export const NAV_CONFIG_FILE = 'nav-config.json';
/**
 * How long startup waits for the file. The shell resolves its first route only after the nav is
 * ready, so this bounds how long a hanging request can hold up the whole app, not just the menu.
 */
export const NAV_CONFIG_TIMEOUT_MS = 2000;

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

/** Logs why there is no usable file and stands for "no file" in its place. */
function noFile(reason: string): undefined {
  log.warn(`${reason}. Using the default menu.`);
  return undefined;
}

/**
 * Loads the operator's `nav-config.json` (#102) and applies it to the nav items.
 *
 * A plain `fetch`, not `ApiClient`: the file sits next to `index.html`, which in SPA mode is a
 * different origin from CouchDB. Nothing here can reject or stall startup past the timeout — every
 * failure is logged and becomes "no file", which means the default menu.
 */
export class NavConfigService {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private pending?: Promise<unknown>;
  /**
   * Merge warnings already logged. Every login mounts a new shell that resolves the menu again
   * from the same file, so without this each problem would be reported once per login.
   */
  private readonly logged = new Set<string>();

  /**
   * @param baseUrl - prefix for the file's URL; Vite's base is `'./'`, so by default the file is
   *   resolved against the page, which is right for the container, `/_utils/` and SPA installs
   * @param timeoutMs - how long to wait for the whole response, body included
   */
  constructor(baseUrl: string = import.meta.env.BASE_URL, timeoutMs: number = NAV_CONFIG_TIMEOUT_MS) {
    this.baseUrl = baseUrl;
    this.timeoutMs = timeoutMs;
  }

  /**
   * Starts the fetch on first call and hands every caller the same result. Never rejects.
   * @returns the parsed file, or `undefined` when there is no usable file (already logged)
   */
  load(): Promise<unknown> {
    this.pending ??= this.fetchFile();
    return this.pending;
  }

  /**
   * Applies the file to `defaults` and logs each part of it that could not be used, once per page.
   * @param defaults - every nav item the app knows
   */
  async resolve(defaults: readonly NavItem[]): Promise<ResolvedNavItem[]> {
    const { items, warnings } = applyNavConfig(defaults, await this.load());
    for (const warning of warnings) {
      if (this.logged.has(warning)) continue;
      this.logged.add(warning);
      log.warn(warning);
    }
    return items;
  }

  private async fetchFile(): Promise<unknown> {
    const url = `${this.baseUrl}${NAV_CONFIG_FILE}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      // no-cache revalidates rather than skipping the cache, so an edit shows on the next reload.
      const resp = await fetch(url, { cache: 'no-cache', signal: controller.signal });
      if (!resp.ok) return noFile(`could not load ${url}: HTTP ${resp.status}`);
      const text = await resp.text();
      try {
        return JSON.parse(text);
      } catch {
        return noFile(`${url} is not valid JSON`);
      }
    } catch (err) {
      if (controller.signal.aborted) {
        return noFile(`could not load ${url}: no answer within ${this.timeoutMs} ms`);
      }
      return noFile(`could not load ${url}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      // Cleared only once the body is read, so a response that stalls mid-body also times out.
      clearTimeout(timer);
    }
  }
}
