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

// Type-only: this module must stay free of Monaco at runtime so it can be unit-tested
// under happy-dom, where importing Monaco crashes on canvas pixel-ratio.
import type * as monaco from 'monaco-editor/editor';

/**
 * The source of a CouchDB function — map, reduce, validate_doc_update, filter — is a single
 * anonymous function expression, `function (doc) { … }`. JavaScript tooling reads that same text
 * as a statement, and a function *declaration* must have a name.
 */
const ANONYMOUS_FUNCTION_HEAD = /^\s*function\s*\(/;

/** TypeScript's diagnostic code for "Identifier expected.", as Monaco publishes it. */
const IDENTIFIER_EXPECTED = '1003';

/** Whether `code` is written as a CouchDB function: `function (…) { … }`, unnamed. */
export function isAnonymousFunctionSource(code: string): boolean {
  return ANONYMOUS_FUNCTION_HEAD.test(code);
}

/**
 * Whether `marker` is the error TypeScript raises against every CouchDB function only because it
 * reads one as a declaration: "Identifier expected." at the `(` where the name would go.
 *
 * Matched on code *and* position. The same code is a real error everywhere else — `emit(doc.)`
 * reports exactly this — which is why Monaco's `diagnosticCodesToIgnore` is not used instead.
 */
export function isAnonymousFunctionNameMarker(
  code: string,
  marker: Pick<monaco.editor.IMarkerData, 'code' | 'startLineNumber' | 'startColumn'>
): boolean {
  if (marker.code !== IDENTIFIER_EXPECTED) return false;
  const head = ANONYMOUS_FUNCTION_HEAD.exec(code);
  if (!head) return false;

  const paren = head[0].length - 1;
  const before = code.slice(0, paren);
  const lineNumber = before.split('\n').length;
  // Monaco columns are 1-based; with no newline before, lastIndexOf's -1 gives `paren + 1`.
  const column = paren - before.lastIndexOf('\n');
  return marker.startLineNumber === lineNumber && marker.startColumn === column;
}
