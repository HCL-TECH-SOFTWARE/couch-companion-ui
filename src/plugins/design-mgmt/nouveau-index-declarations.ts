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

/** Ambient declarations for a Nouveau index function, handed to Monaco's JavaScript service while one is open (#101). */
export const NOUVEAU_INDEX_DECLARATIONS = `/** Options for one field of a Nouveau index. */
interface NouveauIndexOptions {
  /** true returns the value in search results. Default false. */
  store?: boolean;
}

/**
 * Adds a field to this document's entry in the Nouveau index.
 * A field keeps the type of its first call; a different type later stops the index from building.
 * @param type How the field is indexed: 'text' is analyzed for full-text search; 'string' is one unanalyzed token, for sorting and faceting; 'double' is a number, for sorting and range queries; 'stored' is only returned in results, not searchable.
 * @param name The field name used in queries. A field named 'default' needs no prefix.
 * @param value The value to index: a string, number or boolean.
 * @param options { store: true } also returns the value in search results.
 */
declare function index(
  type: 'text' | 'string' | 'double' | 'stored',
  name: string,
  value: string | number | boolean,
  options?: NouveauIndexOptions
): void;
`;
