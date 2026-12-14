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
 * On-demand E2E: Nouveau full-text indexes against a REAL Nouveau-enabled CouchDB (#101). Needs
 * only `CCA_E2E_COUCH_URL` plus auth (see `.env.example`) — no GitHub variables. Run via
 * `npm run test:e2e`; the opt-in compose overlay in `.devcontainer/` provides a suitable server.
 *
 * SKIPS visibly (`describe.skipIf` plus a `console.warn` naming the reason) when a variable is
 * missing, authentication fails, the account is not a server admin, or Nouveau is not
 * `available` (off, unreachable, or unconfirmable). Every write lands in a throwaway database
 * that `afterAll` drops.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ApiClient } from '../../src/services/api-client.js';
import { dbPath, docPath } from '../../src/services/db-mgmt-service.js';
import { NouveauService, type NouveauState } from '../../src/services/nouveau-service.js';

import { loadCouchEnv, missingCouchVar, type E2eCouchEnv } from './helpers/env.js';
import { fetchAdminJwt } from './helpers/keycloak-auth.js';
import { newRunId, assertNotProtectedDb } from './helpers/run-context.js';

/** Builds an authenticated client, or throws with the reason authentication failed. */
async function authenticate(env: E2eCouchEnv): Promise<ApiClient> {
  const api = new ApiClient(env.couchUrl);
  if (env.authMode === 'basic') {
    api.setCredential({ kind: 'basic', username: env.adminUser, password: env.adminPassword });
  } else {
    api.setToken(await fetchAdminJwt(env));
  }
  return api;
}

/** Why this run cannot proceed, or `null`. Order: config, auth, admin, Nouveau availability. */
async function computeSkipReason(): Promise<{ reason: string | null; api: ApiClient | null }> {
  const missing = missingCouchVar();
  if (missing) return { reason: `${missing} is not set`, api: null };

  let api: ApiClient;
  try {
    api = await authenticate(loadCouchEnv());
    const session = await api.request<{ userCtx?: { roles?: string[] } }>('GET', '/_session');
    if (!session?.userCtx?.roles?.includes('_admin')) {
      return { reason: 'not a server admin', api: null };
    }
  } catch (err) {
    return { reason: `could not authenticate: ${(err as Error).message}`, api: null };
  }

  const state = await new NouveauService(api, () => true).availability();
  switch (state) {
    case 'available':
      return { reason: null, api };
    case 'disabled':
      return { reason: '[nouveau] enable is off', api: null };
    case 'unreachable':
      return { reason: 'Nouveau server unreachable', api: null };
    default:
      return { reason: 'availability check failed', api: null };
  }
}

const { reason: skipReason, api: gateApi } = await computeSkipReason();

if (skipReason !== null) {
  // eslint-disable-next-line no-console -- test-harness diagnostic; this suite is not production code.
  console.warn(
    `[e2e] SKIPPED nouveau: ${skipReason}. Set CCA_E2E_COUCH_URL (plus CCA_E2E_AUTH_MODE and ` +
      'admin credentials) against a CouchDB 3.5.3+ with Nouveau enabled and reachable to run ' +
      'the Nouveau E2E suite. `npm test` never reaches this file.',
  );
}

/** The example from issue #101. The field is named `title`, so `title:apple` matches. */
const NOUVEAU_BLOCK = {
  by_title: {
    index:
      "function (doc) { if (typeof doc.title === 'string') { index('text', 'title', doc.title, { store: true }); } }",
    default_analyzer: 'standard',
    field_analyzers: { title_de: 'german' },
    lucene_version: 10,
  },
};

const DDOC_ID = '_design/search';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(skipReason !== null)('Nouveau E2E (real Nouveau-enabled CouchDB)', () => {
  const api = gateApi!;
  let dbName!: string;
  const ids: Record<string, string> = {};
  /** `confirmWithIndex` taken straight after the ddoc PUT, before any query (#101 B1). */
  let confirmedAfterSave!: NouveauState;

  beforeAll(async () => {
    dbName = `e2e-nouveau-${newRunId()}`;
    assertNotProtectedDb(dbName);
    await api.request('PUT', dbPath(dbName));
    await api.request('PUT', docPath(dbName, DDOC_ID), { nouveau: NOUVEAU_BLOCK });
    confirmedAfterSave = await new NouveauService(api, () => true).confirmWithIndex(
      dbName,
      DDOC_ID,
      'by_title',
    );
    for (const [key, title] of [
      ['pie', 'Apple pie'],
      ['crumble', 'Apple crumble'],
      ['bread', 'Banana bread'],
    ] as const) {
      ids[key] = `doc-${key}`;
      await api.request('PUT', docPath(dbName, ids[key]), { title });
    }
  }, 120_000);

  afterAll(async () => {
    try {
      await api.request('DELETE', dbPath(dbName));
    } catch (err) {
      console.warn(`[e2e] could not drop database "${dbName}" (tolerated):`, (err as Error).message);
    }
  }, 120_000);

  it('confirmWithIndex right after saving the index reads as available', () => {
    // Before any query, the saved index answers 404 "Index does not exist" until something opens
    // it. That answer comes from the Nouveau server itself, so it proves Nouveau is on and
    // reachable.
    expect(confirmedAfterSave).toBe('available');
  });

  it('the design doc round-trips its nouveau block', async () => {
    const ddoc = await api.request<{ nouveau?: unknown }>('GET', docPath(dbName, DDOC_ID));
    expect(ddoc.nouveau).toEqual(NOUVEAU_BLOCK);
  });

  it('_nouveau finds the two apple docs', async () => {
    interface QueryResult {
      total_hits: number;
      hits: { id: string }[];
    }
    let result: QueryResult | undefined;
    // Bounded retry: the index builds on first query and may briefly report fewer hits.
    for (let attempt = 0; attempt < 10; attempt++) {
      result = await api.request<QueryResult>(
        'POST',
        `${docPath(dbName, DDOC_ID)}/_nouveau/by_title`,
        { q: 'title:apple', limit: 10 },
      );
      if (result.total_hits === 2) break;
      await sleep(500);
    }
    expect(result?.total_hits).toBe(2);
    expect(result?.hits.map((h) => h.id).sort()).toEqual([ids.crumble, ids.pie].sort());
  });

  it('_nouveau_info reports the index once a query has brought it up to date', async () => {
    // Nothing builds the index until it is queried: until then info answers 404 "Index does not
    // exist" or num_docs 0. A query waits for the index to catch up (update=true is the default),
    // so run one here rather than depend on the query test above having run first.
    await api.request('POST', `${docPath(dbName, DDOC_ID)}/_nouveau/by_title`, {
      q: 'title:apple',
      limit: 1,
    });
    const info = await api.request<{ search_index?: { num_docs?: number } }>(
      'GET',
      `${docPath(dbName, DDOC_ID)}/_nouveau_info/by_title`,
    );
    expect(info.search_index?.num_docs).toBe(3);
  });

  it('NouveauService.query and info answer for the saved index', async () => {
    const svc = new NouveauService(api, () => true);
    // Query first: info answers null until something opens the index. Same bounded retry as the
    // raw query test, since the index builds on first query and may briefly report fewer hits.
    let result = await svc.query(dbName, DDOC_ID, 'by_title', {
      q: 'title:apple',
      limit: 10,
      include_docs: true,
    });
    for (let attempt = 1; attempt < 10 && result.total_hits !== 2; attempt++) {
      await sleep(500);
      result = await svc.query(dbName, DDOC_ID, 'by_title', {
        q: 'title:apple',
        limit: 10,
        include_docs: true,
      });
    }
    expect(result.total_hits).toBe(2);
    expect(result.total_hits_relation).toBe('EQUAL_TO');
    expect(result.hits.map((h) => h.id).sort()).toEqual([ids.crumble, ids.pie].sort());
    for (const hit of result.hits) {
      expect(hit.doc?._id).toBe(hit.id);
      expect(typeof hit.fields?.title).toBe('string');
    }

    const info = await svc.info(dbName, DDOC_ID, 'by_title');
    expect(info).not.toBeNull();
    expect(info?.search_index.num_docs).toBe(3);
  });
});
