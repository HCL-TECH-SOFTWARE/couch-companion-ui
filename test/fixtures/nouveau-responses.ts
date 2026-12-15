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
 * Real CouchDB responses for the Nouveau (full-text search) endpoints, used as
 * unit-test fixtures. Entries marked "3.5.3 Nouveau-on" were captured on
 * 2026-12-09 against `couchdb:3.5.3` + `couchdb:3.5.3-nouveau` started with
 * `.devcontainer/docker-compose.nouveau.yml`; "recorded on 3.5.2 Nouveau-off"
 * entries come from tasks/101-nouveau-notes.md. The `query*` entries were
 * captured on 2026-12-12 against `couchdb:3.5.3` and its `-nouveau` overlay (db
 * `nouveau_pr3_probe`; docs pie, crumble, bread; index `by_title`). Bodies are trimmed to the
 * fields that matter; `error` / `reason` are exact, except where a comment says
 * the body is inferred.
 */

export type NouveauFixtureKey =
  | 'configSectionEnabled'
  | 'configSectionDefault'
  | 'configNonAdmin'
  | 'analyzeOk'
  | 'analyzeDisabled'
  | 'analyzeNonAdmin'
  | 'analyzeUnreachable'
  | 'infoOk'
  | 'infoUnreachable'
  | 'infoDisabled'
  | 'infoIndexNotOpen'
  | 'queryOk'
  | 'queryApple'
  | 'queryWithDocs'
  | 'queryBadSort'
  | 'queryBadSyntax'
  | 'queryCompileError'
  | 'queryUnreachable'
  | 'queryIndexNotFound'
  | 'queryMissing'
  | 'saveBrokenIndex';

export const NOUVEAU_FIXTURES: Record<
  NouveauFixtureKey,
  { status: number; body: unknown }
> = {
  // GET /_node/_local/_config/nouveau, captured on 3.5.3 Nouveau-on, 2026-12-09.
  configSectionEnabled: {
    status: 200,
    body: { enable: 'true', url: 'http://nouveau:5987' },
  },

  // GET /_node/_local/_config/nouveau, recorded on 3.5.2 Nouveau-off,
  // tasks/101-nouveau-notes.md (no `enable` key).
  configSectionDefault: {
    status: 200,
    body: { url: 'http://127.0.0.1:5987' },
  },

  // GET /_node/_local/_config/nouveau as a non-admin. Only the 401 status is
  // recorded (3.5.2 Nouveau-off, tasks/101-nouveau-notes.md); the body is
  // inferred, not captured: CouchDB's usual server-admin refusal.
  configNonAdmin: {
    status: 401,
    body: { error: 'unauthorized', reason: 'You are not a server admin.' },
  },

  // POST /_nouveau_analyze {"analyzer":"standard","text":"probe"}, captured on
  // 3.5.3 Nouveau-on, 2026-12-09.
  analyzeOk: {
    status: 200,
    body: { tokens: ['probe'] },
  },

  // POST /_nouveau_analyze with Nouveau off, recorded on 3.5.2 Nouveau-off,
  // tasks/101-nouveau-notes.md.
  analyzeDisabled: {
    status: 404,
    body: { error: 'not_found', reason: 'missing' },
  },

  // POST /_nouveau_analyze as a non-admin. The 401 status and the reason text
  // are recorded (3.5.2 Nouveau-off, tasks/101-nouveau-notes.md); the `error`
  // key is inferred, not captured.
  analyzeNonAdmin: {
    status: 401,
    body: { error: 'unauthorized', reason: 'You are not a server admin.' },
  },

  // POST /_nouveau_analyze with the `nouveau` container stopped, captured on
  // 3.5.3 Nouveau-on, 2026-12-09.
  analyzeUnreachable: {
    status: 500,
    body: {
      error: 'unknown_error',
      reason:
        'No connection in the pool with enough capacity available to open a new stream.',
    },
  },

  // GET /{db}/_design/search/_nouveau_info/by_title after the index had built
  // 2 docs, captured on 3.5.3 Nouveau-on, 2026-12-09. `search_index.num_docs`
  // is the indexed-document count.
  infoOk: {
    status: 200,
    body: {
      name: '_design/search/by_title',
      search_index: {
        update_seq: 3,
        purge_seq: 0,
        num_docs: 2,
        disk_size: 4973,
        signature:
          '3a7a7ab699c55bce09c8577524170a0459031a0385028ad6dddbd9d4f2d9e519',
      },
    },
  },

  // GET /{db}/_design/search/_nouveau_info/by_title with the `nouveau`
  // container stopped, captured on 3.5.3 Nouveau-on, 2026-12-09.
  infoUnreachable: {
    status: 500,
    body: {
      error: 'unknown_error',
      reason:
        'No connection in the pool with enough capacity available to open a new stream.',
    },
  },

  // GET /{db}/{ddoc}/_nouveau_info/{index} with `[nouveau] enable = false`,
  // verified on 3.5.3 with enable=false. Caveat: a missing ddoc with Nouveau ON
  // answers the same 404 `not_found`/`missing` on 3.5.3. Accepted residual
  // risk: confirmWithIndex only runs on the just-loaded saved ddoc.
  infoDisabled: {
    status: 404,
    body: { error: 'not_found', reason: 'missing' },
  },

  // GET /{db}/{ddoc}/_nouveau_info/{index}, captured on 3.5.3: a saved index the
  // Nouveau server hasn't opened yet (no query or background build since the
  // save). It lasts until something opens the index. Answered by the Nouveau
  // server itself: with Nouveau stopped the same request is a 500 (see
  // infoUnreachable).
  infoIndexNotOpen: {
    status: 404,
    body: { error: 'not_found', reason: 'Index does not exist' },
  },

  // POST /{db}/_design/search/_nouveau/by_title {"q":"default:hello"},
  // captured on 3.5.3 Nouveau-on, 2026-12-09.
  queryOk: {
    status: 200,
    body: {
      update_latency: 132,
      total_hits_relation: 'EQUAL_TO',
      total_hits: 1,
      ranges: {},
      hits: [
        {
          order: [
            { value: 0.13076457, '@type': 'float' },
            { value: 'a', '@type': 'string' },
          ],
          id: 'a',
          fields: { default: 'Hello world' },
        },
      ],
      counts: {},
      bookmark:
        'W1t7InZhbHVlIjowLjEzMDc2NDU3LCJAdHlwZSI6ImZsb2F0In0seyJ2YWx1ZSI6ImEiLCJAdHlwZSI6InN0cmluZyJ9XV0',
    },
  },

  // POST …/_nouveau/by_title {"q":"title:apple","limit":25}, captured on 3.5.3 Nouveau-on, 2026-12-12.
  queryApple: {
    status: 200,
    body: {
      update_latency: 417,
      total_hits_relation: 'EQUAL_TO',
      total_hits: 2,
      ranges: {},
      hits: [
        { order: [{ value: 0.082873434, '@type': 'float' }, { value: 'crumble', '@type': 'string' }], id: 'crumble', fields: { title: 'Apple crumble', price: 3.0 } },
        { order: [{ value: 0.082873434, '@type': 'float' }, { value: 'pie', '@type': 'string' }], id: 'pie', fields: { title: 'Apple pie', price: 4.5 } },
      ],
      counts: {},
      bookmark: 'W1t7InZhbHVlIjowLjA4Mjg3MzQzNCwiQHR5cGUiOiJmbG9hdCJ9LHsidmFsdWUiOiJwaWUiLCJAdHlwZSI6InN0cmluZyJ9XV0',
    },
  },

  // The same query with "limit":1,"include_docs":true: each hit gains `doc`. Captured 2026-12-12.
  queryWithDocs: {
    status: 200,
    body: {
      update_latency: 0,
      total_hits_relation: 'EQUAL_TO',
      total_hits: 2,
      ranges: {},
      hits: [
        {
          order: [{ value: 0.082873434, '@type': 'float' }, { value: 'crumble', '@type': 'string' }],
          id: 'crumble',
          fields: { title: 'Apple crumble', price: 3.0 },
          doc: { _id: 'crumble', _rev: '1-68b4419a7fcb4fb89de2e33aad78e028', title: 'Apple crumble', price: 3 },
        },
      ],
      counts: {},
      bookmark: 'W1t7InZhbHVlIjowLjA4Mjg3MzQzNCwiQHR5cGUiOiJmbG9hdCJ9LHsidmFsdWUiOiJjcnVtYmxlIiwiQHR5cGUiOiJzdHJpbmcifV1d',
    },
  },

  // {"q":"*:*","sort":"title"}: `title` is a `text` field, which cannot sort. Captured 2026-12-12.
  // (`price`/`-price` and `title_s` sort fine; `price<double>` answers 400 "price<double> is not a
  // valid sort parameter".)
  queryBadSort: { status: 400, body: { error: 'bad_request', reason: "can't sort on field title" } },

  // {"q":"title:(apple"}, captured 2026-12-12. The reason ends in two spaces, as captured.
  queryBadSyntax: { status: 400, body: { error: 'bad_request', reason: 'Syntax Error, cannot parse title:(apple:  ' } },

  // A query on an index whose function is `function (doc) { index("text", ` (saved with 201:
  // CouchDB does not validate Nouveau functions on save), captured 2026-12-12. `error` carries the
  // JavaScript error inside an Erlang term; `reason` is a stack trace.
  queryCompileError: {
    status: 500,
    body: {
      error: String.raw`{nocatch,{compilation_error,<<"(new Error(\"Line 1: Unexpected end of input\", \"./share/server/main.js\", 1)) (function (doc) { index(\"text\", )">>}}`,
      reason:
        '[{couch_os_process,prompt,2,[{file,"src/couch_os_process.erl"},{line,48}]},\n' +
        ' {couch_query_servers,proc_prompt,2,\n' +
        '                      [{file,"src/couch_query_servers.erl"},{line,681}]},\n' +
        ' {nouveau_index_updater,update,1,\n' +
        '                        [{file,"src/nouveau_index_updater.erl"},{line,98}]}]',
    },
  },

  // POST …/_nouveau/by_title with the `nouveau` container stopped, captured 2026-12-12 (the same
  // body as infoUnreachable).
  queryUnreachable: {
    status: 500,
    body: { error: 'unknown_error', reason: 'No connection in the pool with enough capacity available to open a new stream.' },
  },

  // POST …/_design/search/_nouveau/nosuch: the ddoc has no index by that name. Captured 2026-12-12.
  queryIndexNotFound: { status: 404, body: { error: 'not_found', reason: 'nosuch not found.' } },

  // POST …/_design/nosuch/_nouveau/by_title: the ddoc does not exist. Captured 2026-12-12. With
  // `[nouveau] enable` off the query is inferred, not captured, to answer the same body:
  // _nouveau_info and _nouveau_analyze do (infoDisabled, analyzeDisabled).
  queryMissing: { status: 404, body: { error: 'not_found', reason: 'missing' } },

  // PUT /{db}/_design/broken whose nouveau index is
  // `function (doc) { index('text', `, captured on 3.5.3 Nouveau-on,
  // 2026-12-09. CouchDB does NOT validate Nouveau index functions on save: it
  // accepts the ddoc (201), so a syntax error only surfaces at index build.
  saveBrokenIndex: {
    status: 201,
    body: {
      ok: true,
      id: '_design/broken',
      rev: '1-2c4def74560019b0c6b0c63bb8ad31b2',
    },
  },
};
