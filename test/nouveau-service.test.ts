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
import { ApiClient } from '../src/services/api-client';
import { ApiError } from '../src/services/api-error';
import { NouveauService, classifyNouveauError, resetNouveauCache } from '../src/services/nouveau-service';
import { NOUVEAU_FIXTURES, type NouveauFixtureKey } from './fixtures/nouveau-responses';
import { jsonResponse } from './helpers/response';

const CONFIG = '/_node/_local/_config/nouveau';
const ANALYZE = '/_nouveau_analyze';

type Route = NouveauFixtureKey | (() => Response | Promise<Response>);

describe('NouveauService', () => {
  let api: ApiClient;
  let urls: string[];
  let calls: { url: string; method: string; body: unknown }[];
  let routes: Record<string, Route>;
  let admin: boolean;
  let svc: NouveauService;
  const realFetch = globalThis.fetch;

  const respond = (r: Route): Response | Promise<Response> => {
    if (typeof r === 'string') {
      const f = NOUVEAU_FIXTURES[r];
      return jsonResponse(f.body, f.status);
    }
    return r();
  };

  const count = (part: string) => urls.filter((u) => u.includes(part)).length;

  beforeEach(() => {
    resetNouveauCache();
    urls = [];
    calls = [];
    routes = {};
    admin = true;
    api = new ApiClient('http://couch.local');
    svc = new NouveauService(api, () => admin);
    // Routes by substring. /_session is answered so a 401 test, which makes ApiClient confirm
    // the session, never reaches the fetch guard.
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      urls.push(url);
      calls.push({ url, method: init?.method ?? 'GET', body: init?.body });
      if (url.endsWith('/_session')) return jsonResponse({ userCtx: { name: 'admin' } });
      for (const [pattern, r] of Object.entries(routes)) {
        if (url.includes(pattern)) return respond(r);
      }
      return jsonResponse({ error: 'not_found', reason: `unrouted: ${url}` }, 404);
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  describe('availability', () => {
    it('admin, enable true and analyze 200 with tokens → available', async () => {
      routes = { [CONFIG]: 'configSectionEnabled', [ANALYZE]: 'analyzeOk' };
      expect(await svc.availability()).toBe('available');
      const call = vi.mocked(globalThis.fetch).mock.calls.find(([u]) => String(u).includes(ANALYZE));
      expect(call?.[1]?.method).toBe('POST');
      expect(call?.[1]?.body).toBe(JSON.stringify({ analyzer: 'standard', text: 'probe' }));
    });

    it('admin with no enable key → disabled, without calling analyze or the enable key', async () => {
      routes = { [CONFIG]: 'configSectionDefault' };
      expect(await svc.availability()).toBe('disabled');
      expect(urls.some((u) => u.includes('/_nouveau_analyze'))).toBe(false);
      expect(urls.some((u) => u.includes('/nouveau/enable'))).toBe(false);
    });

    it('admin, enable "false" → disabled', async () => {
      routes = { [CONFIG]: () => jsonResponse({ enable: 'false' }) };
      expect(await svc.availability()).toBe('disabled');
      expect(count(ANALYZE)).toBe(0);
    });

    it('admin, enable " TRUE " → probes analyze', async () => {
      routes = { [CONFIG]: () => jsonResponse({ enable: ' TRUE ' }), [ANALYZE]: 'analyzeOk' };
      expect(await svc.availability()).toBe('available');
      expect(count(ANALYZE)).toBe(1);
    });

    it('admin, analyze 404 → disabled', async () => {
      routes = { [CONFIG]: 'configSectionEnabled', [ANALYZE]: 'analyzeDisabled' };
      expect(await svc.availability()).toBe('disabled');
    });

    it('admin, analyze unreachable fixture → unreachable', async () => {
      routes = { [CONFIG]: 'configSectionEnabled', [ANALYZE]: 'analyzeUnreachable' };
      expect(await svc.availability()).toBe('unreachable');
    });

    it('admin, analyze 400 → unknown', async () => {
      routes = {
        [CONFIG]: 'configSectionEnabled',
        [ANALYZE]: () => jsonResponse({ error: 'bad_request', reason: 'nope' }, 400),
      };
      expect(await svc.availability()).toBe('unknown');
    });

    it('admin, analyze 200 without tokens → unknown', async () => {
      routes = { [CONFIG]: 'configSectionEnabled', [ANALYZE]: () => jsonResponse({ ok: true }) };
      expect(await svc.availability()).toBe('unknown');
    });

    it.each([
      ['401', () => jsonResponse(NOUVEAU_FIXTURES.configNonAdmin.body, 401)],
      ['403', () => jsonResponse({ error: 'forbidden', reason: 'no' }, 403)],
      ['404', () => jsonResponse({ error: 'not_found', reason: 'missing' }, 404)],
      ['500', () => jsonResponse({ error: 'unknown_error', reason: 'boom' }, 500)],
    ])('admin, config %s → unknown, no analyze', async (_label, make) => {
      routes = { [CONFIG]: make, [ANALYZE]: 'analyzeOk' };
      expect(await svc.availability()).toBe('unknown');
      expect(count(ANALYZE)).toBe(0);
    });

    it('admin, fetch throws TypeError → unknown', async () => {
      globalThis.fetch = vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }) as typeof fetch;
      expect(await svc.availability()).toBe('unknown');
    });

    it('non-admin → unknown with zero requests', async () => {
      admin = false;
      expect(await svc.availability()).toBe('unknown');
      expect(urls).toEqual([]);
    });

    it('caches available and disabled: a second call makes no request', async () => {
      routes = { [CONFIG]: 'configSectionEnabled', [ANALYZE]: 'analyzeOk' };
      expect(await svc.availability()).toBe('available');
      urls.length = 0;
      expect(await svc.availability()).toBe('available');
      expect(urls).toEqual([]);

      resetNouveauCache();
      routes = { [CONFIG]: 'configSectionDefault' };
      expect(await svc.availability()).toBe('disabled');
      urls.length = 0;
      expect(await svc.availability()).toBe('disabled');
      expect(urls).toEqual([]);
    });

    it('does not cache unreachable or unknown: a second call probes again', async () => {
      routes = { [CONFIG]: 'configSectionEnabled', [ANALYZE]: 'analyzeUnreachable' };
      expect(await svc.availability()).toBe('unreachable');
      expect(await svc.availability()).toBe('unreachable');
      expect(count(CONFIG)).toBe(2);

      resetNouveauCache();
      urls.length = 0;
      routes = { [CONFIG]: 'configNonAdmin' };
      expect(await svc.availability()).toBe('unknown');
      expect(await svc.availability()).toBe('unknown');
      expect(count(CONFIG)).toBe(2);
    });

    it('concurrent callers share one probe', async () => {
      routes = { [CONFIG]: 'configSectionEnabled', [ANALYZE]: 'analyzeOk' };
      const [a, b] = await Promise.all([svc.availability(), svc.availability()]);
      expect([a, b]).toEqual(['available', 'available']);
      expect(count(CONFIG)).toBe(1);
    });

    it('refresh: true bypasses the cache', async () => {
      routes = { [CONFIG]: 'configSectionDefault' };
      expect(await svc.availability()).toBe('disabled');
      routes = { [CONFIG]: 'configSectionEnabled', [ANALYZE]: 'analyzeOk' };
      expect(await svc.availability({ refresh: true })).toBe('available');
      urls.length = 0;
      expect(await svc.availability()).toBe('available');
      expect(urls).toEqual([]);
    });

    it('a stale unknown probe settling after a refresh does not evict the refresh result', async () => {
      let releaseStale!: () => void;
      const gate = new Promise<void>((r) => {
        releaseStale = r;
      });
      // First probe: the config read hangs, then 401s → unknown.
      routes = {
        [CONFIG]: async () => {
          await gate;
          return jsonResponse(NOUVEAU_FIXTURES.configNonAdmin.body, 401);
        },
      };
      const stale = svc.availability();
      await vi.waitFor(() => expect(count(CONFIG)).toBe(1));

      routes = { [CONFIG]: 'configSectionEnabled', [ANALYZE]: 'analyzeOk' };
      expect(await svc.availability({ refresh: true })).toBe('available');

      releaseStale();
      expect(await stale).toBe('unknown');

      urls.length = 0;
      expect(await svc.availability()).toBe('available');
      expect(urls).toEqual([]);
    });

    it('a different base URL probes separately', async () => {
      routes = { [CONFIG]: 'configSectionEnabled', [ANALYZE]: 'analyzeOk' };
      await svc.availability();
      api.setBaseUrl('http://other.local');
      urls.length = 0;
      expect(await svc.availability()).toBe('available');
      expect(count('http://other.local' + CONFIG)).toBe(1);
    });
  });

  describe('confirmWithIndex', () => {
    const confirm = () => svc.confirmWithIndex('testdb', '_design/search', 'by_title');

    it('200 → available, and requests the _nouveau_info URL', async () => {
      routes = { _nouveau_info: 'infoOk' };
      expect(await confirm()).toBe('available');
      expect(urls[0]?.endsWith('/testdb/_design/search/_nouveau_info/by_title')).toBe(true);
    });

    it('404 not_found/missing (Nouveau switched off) → disabled', async () => {
      routes = { _nouveau_info: 'infoDisabled' };
      expect(await confirm()).toBe('disabled');
    });

    it('404 "Index does not exist" (the Nouveau server answering for an index it has not opened) → available', async () => {
      routes = { _nouveau_info: 'infoIndexNotOpen' };
      expect(await confirm()).toBe('available');
    });

    it('the same request with the Nouveau server stopped (500) → unreachable', async () => {
      routes = { _nouveau_info: 'infoUnreachable' };
      expect(await confirm()).toBe('unreachable');
    });

    it('404 with a reason other than the two known ones → unknown', async () => {
      routes = {
        _nouveau_info: () => jsonResponse({ error: 'not_found', reason: 'index does not exist' }, 404),
      };
      expect(await confirm()).toBe('unknown');
    });

    it('404 "<name> not found." (index not in the ddoc) → unknown', async () => {
      routes = {
        _nouveau_info: () => jsonResponse({ error: 'not_found', reason: 'by_title not found.' }, 404),
      };
      expect(await confirm()).toBe('unknown');
    });

    it('503 → unreachable', async () => {
      routes = { _nouveau_info: () => jsonResponse({ error: 'x', reason: 'y' }, 503) };
      expect(await confirm()).toBe('unreachable');
    });

    it('403 → unknown', async () => {
      routes = { _nouveau_info: () => jsonResponse({ error: 'forbidden', reason: 'no' }, 403) };
      expect(await confirm()).toBe('unknown');
    });

    it('TypeError → unknown', async () => {
      globalThis.fetch = vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }) as typeof fetch;
      expect(await confirm()).toBe('unknown');
    });

    it('does not touch the cache', async () => {
      routes = { _nouveau_info: 'infoOk', [CONFIG]: 'configSectionEnabled', [ANALYZE]: 'analyzeOk' };
      await confirm();
      urls.length = 0;
      expect(await svc.availability()).toBe('available');
      expect(count(CONFIG)).toBe(1);
    });
  });

  describe('query', () => {
    it('POSTs the params as JSON to _nouveau/{index} and resolves with the body', async () => {
      routes = { '/_nouveau/': 'queryApple' };
      const result = await svc.query('testdb', '_design/search', 'by title', { q: 'title:apple', limit: 25 });
      expect(result).toEqual(NOUVEAU_FIXTURES.queryApple.body);
      expect(calls).toHaveLength(1);
      expect(calls[0].method).toBe('POST');
      expect(calls[0].url.endsWith('/testdb/_design/search/_nouveau/by%20title')).toBe(true);
      expect(JSON.parse(calls[0].body as string)).toEqual({ q: 'title:apple', limit: 25 });
    });

    it('rejects with the ApiError for an error answer', async () => {
      routes = { '/_nouveau/': 'queryCompileError' };
      const err = await svc.query('testdb', '_design/search', 'by_title', { q: 'x' }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(500);
      expect((err as ApiError).body).toEqual(NOUVEAU_FIXTURES.queryCompileError.body);
    });
  });

  describe('info', () => {
    it('GETs _nouveau_info/{index} and resolves with the body', async () => {
      routes = { _nouveau_info: 'infoOk' };
      expect(await svc.info('testdb', '_design/search', 'by_title')).toEqual(NOUVEAU_FIXTURES.infoOk.body);
      expect(calls).toHaveLength(1);
      expect(calls[0].method).toBe('GET');
      expect(calls[0].url.endsWith('/testdb/_design/search/_nouveau_info/by_title')).toBe(true);
    });

    it('resolves null for 404 "Index does not exist" (not opened since it was saved)', async () => {
      routes = { _nouveau_info: 'infoIndexNotOpen' };
      expect(await svc.info('testdb', '_design/search', 'by_title')).toBeNull();
    });

    it.each([
      ['infoDisabled', 404],
      ['infoUnreachable', 500],
    ] as const)('rejects for %s with status %i', async (key, status) => {
      routes = { _nouveau_info: key };
      await expect(svc.info('testdb', '_design/search', 'by_title')).rejects.toMatchObject({ status });
    });
  });

  describe('classifyNouveauError', () => {
    it.each([
      ['queryCompileError', { kind: 'compile', detail: 'Line 1: Unexpected end of input' }],
      ['queryUnreachable', { kind: 'unreachable', detail: 'No connection in the pool with enough capacity available to open a new stream.' }],
      ['queryMissing', { kind: 'not_found', detail: 'missing' }],
      ['queryIndexNotFound', { kind: 'not_found', detail: 'nosuch not found.' }],
      ['queryBadSort', { kind: 'rejected', detail: "can't sort on field title" }],
      ['queryBadSyntax', { kind: 'rejected', detail: 'Syntax Error, cannot parse title:(apple:  ' }],
    ] as const)('classifies the captured %s body', async (key, expected) => {
      routes = { '/_nouveau/': key };
      const err = await svc.query('testdb', '_design/search', 'by_title', { q: 'x' }).catch((e: unknown) => e);
      expect(classifyNouveauError(err)).toEqual(expected);
    });

    it('a compile error without an Error("…") text falls back to body.error', () => {
      const err = new ApiError(500, 'x', { error: '{nocatch,{compilation_error,<<"oops">>}}', reason: '[]' });
      expect(classifyNouveauError(err)).toEqual({ kind: 'compile', detail: '{nocatch,{compilation_error,<<"oops">>}}' });
    });

    it('a 503 without a body is unreachable, with the message', () => {
      expect(classifyNouveauError(new ApiError(503, 'Service Unavailable'))).toEqual({ kind: 'unreachable', detail: 'Service Unavailable' });
    });

    it('a TypeError is network, with its message', () => {
      expect(classifyNouveauError(new TypeError('Failed to fetch'))).toEqual({ kind: 'network', detail: 'Failed to fetch' });
    });
  });
});
