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

import { html, css, nothing } from 'lit';
import type { PropertyValues } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { CcaElement } from '../../components/cca-element.js';
import { getContext } from '../../context.js';
import {
  classifyNouveauError,
  type NouveauFailure,
  type NouveauFailureKind,
  type NouveauHit,
  type NouveauInfo,
  type NouveauQuery,
  type NouveauResult,
  type NouveauState,
} from '../../services/nouveau-service.js';

export interface NouveauQueryForm {
  q: string;
  limit: string;
  sort: string;
  includeDocs: boolean;
}

export const DEFAULT_NOUVEAU_QUERY_FORM: NouveauQueryForm = { q: '', limit: '25', sort: '', includeDocs: false };

export const NOUVEAU_FAILURE_HEADLINES: Record<NouveauFailureKind, string> = {
  compile: "The index function doesn't compile",
  unreachable: "The Nouveau server can't be reached",
  not_found: "Nouveau isn't enabled on this server, or the index isn't saved",
  rejected: 'CouchDB rejected the query',
  network: "Couldn't reach CouchDB",
};

const DEFAULT_FIELD_HINT =
  ' A query without a field name searches the field called default: name one, as in title:apple.';

/** What the index status strip shows: loading, the answer (`null` = not built yet) or why there is none. */
type IndexStatus =
  | { kind: 'loading' }
  | { kind: 'info'; info: NouveauInfo | null }
  | { kind: 'error'; failure: NouveauFailure };

/** What the last run asked for; the results are described against it, not against the live form. */
type RunInfo = { q: string; includeDocs: boolean };

@customElement('cca-nouveau-query')
export class CcaNouveauQuery extends CcaElement {
  static styles = css`
    :host {
      display: block;
      color: var(--wa-color-text-normal);
    }
    .stack {
      display: flex;
      flex-direction: column;
      gap: var(--wa-space-m);
    }
    .form {
      display: grid;
      grid-template-columns: 1fr max-content;
      gap: var(--wa-space-s) var(--wa-space-m);
      align-items: end;
    }
    .form .wide {
      grid-column: 1 / -1;
    }
    .note {
      margin: 0;
      color: var(--wa-color-text-quiet);
      font-size: var(--wa-font-size-s);
    }
    .running {
      display: flex;
      align-items: center;
      gap: var(--wa-space-s);
    }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    th,
    td {
      padding: var(--wa-space-xs) var(--wa-space-s);
      border-bottom: var(--wa-border-width-s) var(--wa-border-style) var(--wa-color-surface-border);
      text-align: start;
      vertical-align: top;
    }
    th {
      color: var(--wa-color-text-quiet);
      font-size: var(--wa-font-size-s);
      font-weight: var(--wa-font-weight-semibold);
    }
    pre {
      margin: 0;
      font-family: var(--wa-font-family-code);
      font-size: var(--wa-font-size-s);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .index-status {
      margin: 0;
      color: var(--wa-color-text-quiet);
      font-size: var(--wa-font-size-s);
    }
    .error-headline {
      font-weight: var(--wa-font-weight-semibold);
    }
    .error-detail {
      margin: var(--wa-space-2xs) 0 0;
      overflow-wrap: anywhere;
    }
  `;

  @property() dbName = '';
  /** Full design-doc id, e.g. `_design/search`. */
  @property() ddocId = '';
  @property() indexName = '';
  @property({ attribute: false }) state: NouveauState | 'checking' = 'checking';
  @property({ type: Boolean }) unsaved = false;
  @property({ attribute: false }) form: NouveauQueryForm = DEFAULT_NOUVEAU_QUERY_FORM;

  @state() private _running = false;
  @state() private _result?: NouveauResult;
  @state() private _failure?: NouveauFailure;
  @state() private _ran: RunInfo = { q: '', includeDocs: false };

  @state() private _indexStatus: IndexStatus = { kind: 'loading' };

  /** Bumped by every run and every change of target; an answer for an older value is dropped. */
  private _seq = 0;
  /** Bumped by every info fetch and every change of target or of runnability; an older info answer is dropped. */
  private _infoSeq = 0;
  /** The target the status strip was last fetched for; `undefined` while the panel is blocked. */
  private _infoTarget?: string;

  disconnectedCallback(): void {
    super.disconnectedCallback();
    // A removed panel (the Test tab was left) drops its late answers and starts no further request.
    this._seq++;
    this._infoSeq++;
  }

  protected willUpdate(changed: PropertyValues): void {
    if (changed.has('dbName') || changed.has('ddocId') || changed.has('indexName')) {
      this._seq++;
      this._running = false;
      this._result = undefined;
      this._failure = undefined;
    }
    this._syncIndexStatus();
  }

  /** Fetches the status on the first runnable render, on turning runnable and on a new target. */
  private _syncIndexStatus(): void {
    const target =
      this._blockedMessage() === undefined ? JSON.stringify([this.dbName, this.ddocId, this.indexName]) : undefined;
    if (target === this._infoTarget) return;
    this._infoTarget = target;
    if (target === undefined) this._infoSeq++;
    else void this._loadIndexStatus();
  }

  private async _loadIndexStatus(): Promise<void> {
    const seq = ++this._infoSeq;
    this._indexStatus = { kind: 'loading' };
    try {
      const info = await getContext().nouveau.info(this.dbName, this.ddocId, this.indexName);
      if (seq !== this._infoSeq) return;
      this._indexStatus = { kind: 'info', info };
      this.dispatchEvent(new CustomEvent('nouveau-available', { bubbles: true, composed: true }));
    } catch (err) {
      if (seq !== this._infoSeq) return;
      this._indexStatus = { kind: 'error', failure: classifyNouveauError(err) };
    }
  }

  private _blockedMessage(): string | undefined {
    switch (this.state) {
      case 'checking':
        return 'Checking whether Nouveau is available…';
      case 'disabled':
        return "Nouveau is turned off on this server, so this index can't be queried.";
      case 'unreachable':
        return "The Nouveau server can't be reached, so this index can't be queried.";
      default:
        return this.unsaved ? 'Save the index first: the Test tab queries the saved version.' : undefined;
    }
  }

  private _canRun(): boolean {
    const limit = Number(this.form.limit);
    return (
      this._blockedMessage() === undefined &&
      !this._running &&
      this.form.q.trim() !== '' &&
      Number.isInteger(limit) &&
      limit >= 1
    );
  }

  private _edit(patch: Partial<NouveauQueryForm>): void {
    this.form = { ...this.form, ...patch };
    this.dispatchEvent(
      new CustomEvent<NouveauQueryForm>('nouveau-query-form-change', {
        detail: this.form,
        bubbles: true,
        composed: true,
      }),
    );
  }

  private async _run(): Promise<void> {
    if (!this._canRun()) return;
    const { q, limit, sort, includeDocs } = this.form;
    const body: NouveauQuery = { q: q.trim(), limit: Number(limit) };
    if (sort.trim() !== '') body.sort = sort.trim();
    if (includeDocs) body.include_docs = true;
    const seq = ++this._seq;
    this._result = undefined;
    this._failure = undefined;
    this._ran = { q, includeDocs };
    this._running = true;
    try {
      const result = await getContext().nouveau.query(this.dbName, this.ddocId, this.indexName, body);
      if (seq !== this._seq) return;
      this._result = result;
      this._running = false;
      this.dispatchEvent(new CustomEvent('nouveau-available', { bubbles: true, composed: true }));
      void this._loadIndexStatus();
    } catch (err) {
      if (seq !== this._seq) return;
      this._failure = classifyNouveauError(err);
      this._running = false;
    }
  }

  private _valueOf(e: Event): string {
    return (e.target as HTMLInputElement).value ?? '';
  }

  private _renderForm() {
    const { form } = this;
    return html`
      <div class="form">
        <wa-input
          data-role="query-q"
          label="Query"
          placeholder="title:apple"
          .value=${form.q}
          @input=${(e: Event) => this._edit({ q: this._valueOf(e) })}
          @keydown=${(e: KeyboardEvent) => {
            if (e.key === 'Enter') void this._run();
          }}
        ></wa-input>
        <wa-input
          data-role="query-limit"
          label="Limit"
          type="number"
          min="1"
          step="1"
          .value=${form.limit}
          @input=${(e: Event) => this._edit({ limit: this._valueOf(e) })}
        ></wa-input>
        <wa-input
          class="wide"
          data-role="query-sort"
          label="Sort"
          placeholder="-price"
          hint="A string or double field, or <score>. Put - in front for descending."
          .value=${form.sort}
          @input=${(e: Event) => this._edit({ sort: this._valueOf(e) })}
        ></wa-input>
        <wa-checkbox
          data-role="query-include-docs"
          .checked=${form.includeDocs}
          @change=${(e: Event) => this._edit({ includeDocs: (e.target as HTMLInputElement).checked })}
          >Include docs</wa-checkbox
        >
        <wa-button
          data-role="query-run"
          variant="brand"
          ?disabled=${!this._canRun()}
          @click=${() => void this._run()}
          >Run</wa-button
        >
      </div>
    `;
  }

  private _renderTotal(result: NouveauResult) {
    const { total_hits: total, hits } = result;
    if (hits.length === 0) {
      return `No hits.${this._ran.q.includes(':') ? '' : DEFAULT_FIELD_HINT}`;
    }
    const count = `${total} ${total === 1 ? 'hit' : 'hits'}`;
    const head = result.total_hits_relation === 'GREATER_THAN_OR_EQUAL_TO' ? `At least ${count}` : count;
    return hits.length < total ? `${head} · showing the first ${hits.length}` : head;
  }

  private _renderHit(hit: NouveauHit) {
    return html`
      <tr data-role="query-hit">
        <td data-role="hit-id">${hit.id}</td>
        <td data-role="hit-order">${hit.order.map((o) => String(o.value)).join(', ')}</td>
        <td data-role="hit-fields">
          ${Object.entries(hit.fields ?? {}).map(([name, value]) => html`<div>${name}: ${JSON.stringify(value)}</div>`)}
        </td>
        ${this._ran.includeDocs
          ? html`<td data-role="hit-doc">
              <wa-details summary="Show"><pre>${JSON.stringify(hit.doc, null, 2)}</pre></wa-details>
            </td>`
          : nothing}
      </tr>
    `;
  }

  private _renderTable(hits: NouveauHit[]) {
    if (hits.length === 0) return nothing;
    return html`<table>
      <thead>
        <tr>
          <th>ID</th>
          <th>Order</th>
          <th>Stored fields</th>
          ${this._ran.includeDocs ? html`<th>Doc</th>` : nothing}
        </tr>
      </thead>
      <tbody>
        ${hits.map((hit) => this._renderHit(hit))}
      </tbody>
    </table>`;
  }

  private _renderResult(result: NouveauResult) {
    return html`
      <div data-role="query-total">${this._renderTotal(result)}</div>
      ${this._renderTable(result.hits)}
    `;
  }

  private _renderIndexStatus() {
    const status = this._indexStatus;
    let body;
    if (status.kind === 'loading') {
      body = 'Index status: loading…';
    } else if (status.kind === 'error') {
      body = `Index status unavailable: ${NOUVEAU_FAILURE_HEADLINES[status.failure.kind]}`;
    } else if (status.info === null) {
      body = 'Index status: not built yet. The first query builds it.';
    } else {
      const { num_docs: n, disk_size: size, update_seq: seq } = status.info.search_index;
      body = html`Index status: ${n} ${n === 1 ? 'document' : 'documents'} indexed ·
        <wa-format-bytes value=${size}></wa-format-bytes> on disk · update seq ${seq}`;
    }
    return html`<p class="index-status" data-role="index-status">${body}</p>`;
  }

  render() {
    const blocked = this._blockedMessage();
    return html`
      <div class="stack">
        ${blocked !== undefined
          ? html`<wa-callout data-role="query-blocked" variant="neutral">${blocked}</wa-callout>`
          : nothing}
        ${blocked === undefined ? this._renderIndexStatus() : nothing}
        ${this._renderForm()}
        ${this._running
          ? html`<div class="running" data-role="query-running">
              <wa-spinner></wa-spinner>
              <span
                >Running the query… The first query after a save builds the index, which can take a while on a
                large database.</span
              >
            </div>`
          : nothing}
        ${this._failure
          ? html`<wa-callout data-role="query-error" variant="danger">
              <div class="error-headline">${NOUVEAU_FAILURE_HEADLINES[this._failure.kind]}</div>
              <p class="error-detail">${this._failure.detail}</p>
            </wa-callout>`
          : nothing}
        ${this._result ? this._renderResult(this._result) : nothing}
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'cca-nouveau-query': CcaNouveauQuery;
  }
}
