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
 * Selector JSON typed into cca-mango's Monaco pane must reach the query.
 *
 * cca-mango listened for `cca-editor-change`, an event cca-monaco-editor has never dispatched
 * (it dispatches `change`), so every edit in the pane was dropped and Run Query kept sending
 * whatever the builder last held. Mounted inside the real host, cca-doc-query, because the
 * host hands the emitted query straight back as `.query` — and that round trip is what would
 * re-print the user's text under the cursor if cca-mango treated it as an outside change.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Prevent monaco-editor from initialising in happy-dom (canvas pixel-ratio crash).
vi.mock("../src/components/cca-monaco-editor.js", () => ({}));

import { getContext } from "../src/context";
import "../src/components/cca-header";
import "../src/components/cca-toast";
import "../src/plugins/db-mgmt/doc-query";

/** Stands in for the editor: Lit sets `.value` on it, and the tests dispatch what it would. */
class CcaMonacoEditorStub extends HTMLElement {
  value = "";
}
if (!customElements.get("cca-monaco-editor")) {
  customElements.define("cca-monaco-editor", CcaMonacoEditorStub);
}

class CcaQueryHistoryStub extends HTMLElement {
  saveHistory() {
    return Promise.resolve();
  }
}
if (!customElements.get("cca-query-history")) {
  customElements.define("cca-query-history", CcaQueryHistoryStub);
}

let mounted: HTMLElement[] = [];

async function settle(el: any) {
  for (let i = 0; i < 10; i++) {
    await el.updateComplete;
    await Promise.resolve();
  }
  await new Promise((r) => setTimeout(r, 0));
  await el.updateComplete;
}

async function mount(): Promise<any> {
  const header = document.createElement("cca-header");
  document.body.appendChild(header);
  mounted.push(header);

  const el = document.createElement("cca-doc-query") as any;
  el.dbName = "testdb";
  el.serverId = "srv-1";
  document.body.appendChild(el);
  mounted.push(el);
  await settle(el);
  return el;
}

function mangoOf(el: any): any {
  return el.shadowRoot!.querySelector("cca-mango")!;
}

function editorOf(el: any): CcaMonacoEditorStub {
  return mangoOf(el).shadowRoot!.querySelector("cca-monaco-editor")!;
}

/** What cca-monaco-editor dispatches on every edit of its model. */
async function type(el: any, text: string) {
  editorOf(el).dispatchEvent(
    new CustomEvent("change", {
      detail: { value: text },
      bubbles: true,
      composed: true,
    }),
  );
  await settle(el);
}

/** The bare selector of the last `_find` request, whichever envelope the screen wraps it in. */
function lastSentSelector(): unknown {
  const queryDocuments = getContext().dbMgmt.queryDocuments as ReturnType<typeof vi.fn>;
  const request = queryDocuments.mock.calls.at(-1)![2];
  return request.selector?.selector ?? request.selector;
}

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(getContext().dbMgmt, "listDatabases").mockResolvedValue([
    { db_name: "testdb", servers: [{ server_id: "srv-1" }] },
  ] as any);
  vi.spyOn(getContext().dbMgmt, "queryDocuments").mockResolvedValue({
    documents: [],
    bookmark: "",
    total_count: 0,
  } as any);
});

afterEach(() => {
  for (const el of mounted) el.remove();
  mounted = [];
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("cca-mango — selector JSON typed into the editor", () => {
  it("is the selector Run Query sends", async () => {
    const el = await mount();

    await type(el, '{"type": "fruit"}');
    el._runQuery();
    await settle(el);

    expect(lastSentSelector()).toEqual({ type: "fruit" });
  });

  it("stays as typed in the editor rather than being re-printed under the cursor", async () => {
    const el = await mount();

    await type(el, '{"type": "fruit"}');

    expect(editorOf(el).value).toBe('{"type": "fruit"}');
  });

  it("is reflected in the builder", async () => {
    const el = await mount();

    await type(el, '{"type": {"$eq": "fruit"}}');

    const conditions = mangoOf(el)._rootGroup.conditions;
    expect(conditions).toHaveLength(1);
    expect(conditions[0]).toMatchObject({ field: "type", operator: "$eq", value: "fruit" });
  });

  it("shows Mango's shorthand equality in the builder as an $eq condition", async () => {
    const el = await mount();

    await type(el, '{"type": "fruit", "deleted": null}');

    const conditions = mangoOf(el)._rootGroup.conditions;
    expect(conditions.map((c: any) => [c.field, c.operator, c.value])).toEqual([
      ["type", "$eq", "fruit"],
      ["deleted", "$eq", null],
    ]);
  });

  it("survives the builder rebuilding the selector afterwards", async () => {
    // Resample, the sort controls and every builder edit re-derive the selector from the builder.
    // A typed condition the builder could not represent would silently vanish from the query.
    const el = await mount();
    await type(el, '{"type": "fruit"}');

    mangoOf(el)._updateQuery();
    await settle(el);
    el._runQuery();
    await settle(el);

    expect(lastSentSelector()).toEqual({ type: { $eq: "fruit" } });
  });

  it("keeps the sort set in the builder", async () => {
    const el = await mount();
    const mango = mangoOf(el);
    mango._sortFields = [{ id: "s1", field: "name", direction: "desc" }];
    mango._updateQuery();
    await settle(el);
    expect(el._sortItems).toEqual([{ field: "name", direction: "desc" }]);

    await type(el, '{"type": "fruit"}');

    expect(el._sortItems).toEqual([{ field: "name", direction: "desc" }]);
  });

  it("is not sent while it is not valid JSON, and says why", async () => {
    const el = await mount();
    await type(el, '{"type": "fruit"}');

    await type(el, '{"type": "fru');
    el._runQuery();
    await settle(el);

    expect(lastSentSelector()).toEqual({ type: "fruit" });
    expect(mangoOf(el)._validationErrors[0]).toMatch(/^Invalid JSON/);
  });

  it("is not sent when it is JSON but not an object", async () => {
    const el = await mount();
    await type(el, '{"type": "fruit"}');

    await type(el, "null");
    el._runQuery();
    await settle(el);

    expect(lastSentSelector()).toEqual({ type: "fruit" });
    expect(mangoOf(el)._validationErrors).toEqual(["Selector must be a JSON object."]);
  });
});
