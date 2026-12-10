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

import type { NavItem } from './types/plugin.js';

/**
 * Nav items no plugin manifest declares. They go through the same `nav-config.json`
 * customisation as the plugin items (#102), which is why they live here rather than inside
 * `cca-nav`. The server-scoped ones carry the `$all` sentinel: their routes match on
 * `/:serverId`, so a bare `/active-tasks` would land on the 404 page.
 */
export const CORE_NAV_ITEMS: readonly NavItem[] = [
  { id: 'setup', label: 'Setup', path: '/setup', icon: 'gears', order: 4 },
  { id: 'active-tasks', label: 'Active Tasks', path: '/active-tasks/$all', icon: 'tasks', order: 5 },
  { id: 'configuration', label: 'Configuration', path: '/configuration/$all', icon: 'sliders', order: 6 },
];
