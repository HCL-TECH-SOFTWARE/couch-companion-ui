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

import { describe, it, expect } from 'vitest';
import {
  isAnonymousFunctionNameMarker,
  isAnonymousFunctionSource,
} from '../src/services/couch-function-source.js';

/** TypeScript's "Identifier expected." as Monaco's TypeScript support publishes it. */
const identifierExpected = (startLineNumber: number, startColumn: number) => ({
  code: '1003',
  startLineNumber,
  startColumn,
});

describe('isAnonymousFunctionSource', () => {
  it('recognises a CouchDB function, with or without a space before the parameters', () => {
    expect(isAnonymousFunctionSource('function (doc) { emit(doc._id); }')).toBe(true);
    expect(isAnonymousFunctionSource('function(doc) {}')).toBe(true);
    expect(isAnonymousFunctionSource('\n  function (keys, values, rereduce) {}')).toBe(true);
  });

  it('does not take a named function or other code for one', () => {
    expect(isAnonymousFunctionSource('function map(doc) {}')).toBe(false);
    expect(isAnonymousFunctionSource('const f = function (doc) {}')).toBe(false);
    expect(isAnonymousFunctionSource('{ "_id": "x" }')).toBe(false);
  });
});

describe('isAnonymousFunctionNameMarker', () => {
  const map = 'function (doc) {\n  emit(doc.type, 1);\n}';

  it('matches "Identifier expected." at the ( where a declaration would have its name', () => {
    expect(isAnonymousFunctionNameMarker(map, identifierExpected(1, 10))).toBe(true);
    expect(isAnonymousFunctionNameMarker('function(doc) {}', identifierExpected(1, 9))).toBe(true);
  });

  it('finds the ( on a later line when the source starts with blank lines', () => {
    const source = '\n\n  function (doc) {}';
    expect(isAnonymousFunctionNameMarker(source, identifierExpected(3, 12))).toBe(true);
  });

  it('keeps "Identifier expected." anywhere else — it is a real error there', () => {
    // `emit(doc.)`: the typo the same code reports, which ignoring 1003 outright would hide.
    const typo = 'function (doc) {\n  emit(doc.);\n}';
    expect(isAnonymousFunctionNameMarker(typo, identifierExpected(2, 12))).toBe(false);
  });

  it('keeps any other error at that position', () => {
    expect(
      isAnonymousFunctionNameMarker(map, { code: '1005', startLineNumber: 1, startColumn: 10 })
    ).toBe(false);
  });

  it('keeps "Identifier expected." when the source is not a CouchDB function', () => {
    expect(isAnonymousFunctionNameMarker('var = 1;', identifierExpected(1, 5))).toBe(false);
  });
});
