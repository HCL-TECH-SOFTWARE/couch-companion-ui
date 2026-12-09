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
 * The shell's first route waits for nav-config.json (#102), and the shell only mounts after the
 * deployment probe and the session restore. So the fetch has to start at bootstrap, ahead of
 * both, or every start pays for one more round trip before the first page appears.
 *
 * Its own file because app.ts bootstraps as an import side effect, once per module registry.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { getContext } from '../src/context';

describe('app bootstrap and nav-config', () => {
  afterEach(() => {
    sessionStorage.clear();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('starts loading nav-config before probing the deployment or restoring the session', async () => {
    const ctx = getContext();
    sessionStorage.setItem(
      'cca_user',
      JSON.stringify({ name: 'kai', roles: ['user'], companionServer: 'http://couch.local' }),
    );
    const load = vi.spyOn(ctx.navConfig, 'load').mockResolvedValue(undefined);
    const probeUp = vi.spyOn(ctx.api, 'probeUp').mockResolvedValue(false);
    const restore = vi.spyOn(ctx.auth, 'restore').mockResolvedValue(undefined);
    vi.spyOn(ctx.api, 'request').mockRejectedValue(new Error('no CouchDB in this test'));

    await import('../src/app.js');
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await vi.waitFor(() => {
      expect(document.querySelector('cca-shell')).not.toBeNull();
    });

    const firstLoad = load.mock.invocationCallOrder[0];
    expect(firstLoad).toBeLessThan(probeUp.mock.invocationCallOrder[0]);
    expect(firstLoad).toBeLessThan(restore.mock.invocationCallOrder[0]);
  });
});
