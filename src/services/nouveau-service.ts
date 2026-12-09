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

import type { ApiClient } from "./api-client.js";
import { ApiError } from "./api-error.js";
import { docPath } from "./db-mgmt-service.js";
import { getLogger } from "./log-service.js";
import { serverKey } from "./single-server.js";

const log = getLogger("services/nouveau-service");

/**
 * Whether Nouveau full-text indexes can be built and queried on this server.
 *
 * - `available`: enabled and its search server answers.
 * - `disabled`: switched off (`[nouveau] enable`), or the endpoint is absent.
 * - `unreachable`: enabled, but the Nouveau server does not answer.
 * - `unknown`: could not be determined (not a server admin, a failed read, a network error).
 */
export type NouveauState = "available" | "unreachable" | "disabled" | "unknown";

const CONFIG_SECTION_PATH = "/_node/_local/_config/nouveau";
const ANALYZE_PATH = "/_nouveau_analyze";

/**
 * Only `available` and `disabled` are kept: the others may change on the next editor open
 * (the Nouveau server comes back, an admin signs in). Concurrent callers share the in-flight
 * promise. Keyed by {@link serverKey} because SPA re-login can change the base URL.
 */
const cache = new Map<string, Promise<NouveauState>>();

/** Drops every cached answer. For tests, and for nothing else. */
export function resetNouveauCache(): void {
  cache.clear();
}

/** Maps an {@link ApiError} status from the Nouveau endpoints to the shared fallthrough states. */
function stateForError(err: unknown): NouveauState {
  if (err instanceof ApiError && err.status >= 500) return "unreachable";
  return "unknown";
}

export class NouveauService {
  constructor(
    private readonly api: ApiClient,
    private readonly isAdmin: () => boolean,
  ) {}

  /**
   * Whether Nouveau is usable on the current server.
   *
   * Non-admins make **no request**: `_nouveau_analyze` is server-admin-only and answers 401,
   * which `ApiClient` would follow with a `/_session` round trip. Admins read the config
   * *section*, never `…/nouveau/enable`, which 404s (a red console line) when the key is unset,
   * the stock state. Only an explicit `enable = true` is worth the analyze probe.
   *
   * @param opts.refresh - skip the cache and probe again ("Check again")
   */
  availability(opts: { refresh?: boolean } = {}): Promise<NouveauState> {
    const key = serverKey(this.api.currentBaseUrl);
    if (!opts.refresh) {
      const cached = cache.get(key);
      if (cached) return cached;
    }
    const probe = this.probe();
    cache.set(key, probe);
    // Evict only our own entry: a stale probe settling late must not remove a newer refresh.
    void probe.then((state) => {
      if (state !== "available" && state !== "disabled" && cache.get(key) === probe) {
        cache.delete(key);
      }
    });
    return probe;
  }

  /**
   * Non-admin refinement for a saved ddoc that already has a Nouveau index: the index's own
   * `_nouveau_info` answers where the admin-only probe cannot. Never reads or writes the cache,
   * since one 404 is weaker evidence than the admin config read.
   *
   * A 404 "Index does not exist" is the Nouveau server's own answer for a saved index it hasn't
   * opened yet (it lasts until something opens the index; with the server stopped the same
   * request is a 500), so it proves Nouveau is enabled and reachable: `available`. A 404
   * `missing` is CouchDB's answer when `[nouveau] enable` is off: `disabled`. Any other 404, such
   * as "<name> not found.", says nothing about Nouveau: `unknown`.
   */
  async confirmWithIndex(db: string, ddocId: string, index: string): Promise<NouveauState> {
    try {
      await this.api.request(
        "GET",
        `${docPath(db, ddocId)}/_nouveau_info/${encodeURIComponent(index)}`,
      );
      return "available";
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        const reason = (err.body as { reason?: unknown } | null)?.reason;
        if (reason === "Index does not exist") return "available";
        if (reason === "missing") return "disabled";
      }
      log.debug?.("nouveau index info not confirmed", err as Error);
      return stateForError(err);
    }
  }

  private async probe(): Promise<NouveauState> {
    if (!this.isAdmin()) {
      log.debug?.("not a server admin; nouveau availability unknown");
      return "unknown";
    }
    try {
      const section = await this.api.request<{ enable?: unknown }>("GET", CONFIG_SECTION_PATH);
      const enable = String(section?.enable ?? "").trim().toLowerCase();
      if (enable !== "true") {
        log.debug?.("[nouveau] enable is not true; nouveau disabled");
        return "disabled";
      }
    } catch (err) {
      log.debug?.("could not read the [nouveau] config section", err as Error);
      return "unknown";
    }
    try {
      const body = await this.api.request<{ tokens?: unknown }>("POST", ANALYZE_PATH, {
        analyzer: "standard",
        text: "probe",
      });
      if (Array.isArray(body?.tokens)) return "available";
      log.debug?.("nouveau analyze answered without tokens");
      return "unknown";
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return "disabled";
      log.debug?.("nouveau analyze probe failed", err as Error);
      return stateForError(err);
    }
  }
}
