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
import { repeat } from 'lit/directives/repeat.js';
import { CcaElement } from '../../components/cca-element.js';

/** Analyzers Nouveau accepts, in the order they are offered. */
export const NOUVEAU_ANALYZERS: readonly string[] = [
  'arabic', 'armenian', 'basque', 'bulgarian', 'catalan', 'chinese', 'cjk', 'classic', 'czech', 'danish',
  'dutch', 'email', 'english', 'finnish', 'french', 'galician', 'german', 'hindi', 'hungarian', 'indonesian',
  'irish', 'italian', 'japanese', 'keyword', 'latvian', 'norwegian', 'persian', 'polish', 'portuguese',
  'romanian', 'russian', 'simple', 'simple_asciifolding', 'spanish', 'standard', 'swedish', 'thai', 'turkish',
  'whitespace',
];

const LUCENE_VERSIONS = [9, 10] as const;
const LEGACY_LUCENE = 9;
const DEFAULT_FIELD_ANALYZER = 'standard';

export type NouveauIndexEntry = {
  index?: string;
  default_analyzer?: string;
  field_analyzers?: Record<string, string>;
  lucene_version?: number;
  [key: string]: unknown;
};

/** Only the keys that changed: `undefined` = untouched, `null` = remove the key. */
export type NouveauSettingsChange = {
  default_analyzer?: string | null;
  field_analyzers?: Record<string, string> | null;
  lucene_version?: 9 | 10 | null;
};

const CHANGE_KEYS = ['default_analyzer', 'field_analyzers', 'lucene_version'] as const;

/** Pure: returns a copy of `entry` with `change` applied. */
export function applyNouveauSettings(
  entry: Record<string, unknown>,
  change: NouveauSettingsChange,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...entry };
  for (const key of CHANGE_KEYS) {
    const value = change[key];
    if (value === undefined) continue;
    if (value === null) delete out[key];
    else out[key] = value;
  }
  return out;
}

type FieldRow = { id: number; name: string; analyzer: string };

const mapKey = (map: Record<string, string> | undefined) => JSON.stringify(map ?? {});

@customElement('cca-nouveau-settings')
export class CcaNouveauSettings extends CcaElement {
  static styles = css`
    :host {
      display: block;
      color: var(--wa-color-text-normal);
    }
    .settings {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: var(--wa-space-m) var(--wa-space-l);
      align-items: start;
    }
    .label {
      padding-top: var(--wa-space-xs);
      color: var(--wa-color-text-quiet);
      font-size: var(--wa-font-size-s);
    }
    .stack {
      display: flex;
      flex-direction: column;
      gap: var(--wa-space-xs);
    }
    .row {
      display: flex;
      align-items: center;
      gap: var(--wa-space-xs);
    }
    .row[data-invalid] {
      outline: 1px solid var(--wa-color-danger-border-quiet);
      border-radius: var(--wa-border-radius-m);
      background: var(--wa-color-danger-fill-quiet);
    }
    .note {
      margin: 0;
      color: var(--wa-color-text-quiet);
      font-size: var(--wa-font-size-s);
    }
    .warning {
      margin: 0;
      color: var(--wa-color-warning-on-quiet);
      font-size: var(--wa-font-size-s);
    }
    /* WA names its inner control only from its label, so every control gets a label attribute.
     * The grid already shows a visible label, so WA's is hidden visually but kept for screen
     * readers (not display:none, which would drop the name). */
    wa-select::part(form-control-label),
    wa-input::part(form-control-label) {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  `;

  @property({ attribute: false }) entry?: NouveauIndexEntry;
  /** Name of the selected index; a change means a different entry, so rows are re-seeded. */
  @property({ attribute: false }) entryName?: string;
  @property({ attribute: false }) savedEntry?: NouveauIndexEntry;
  @property({ type: Boolean }) readOnly = false;

  @state() private _rows: FieldRow[] = [];

  private _nextRowId = 0;
  private _seeded = false;
  /** Key of the map the rows currently represent; lets a re-render with our own emitted value keep in-progress rows. */
  private _rowsKey = mapKey(undefined);

  protected willUpdate(changed: PropertyValues): void {
    if (!changed.has('entry') && !changed.has('entryName')) return;
    const key = mapKey(this.entry?.field_analyzers);
    // The host echoing our own emitted map back must not discard half-edited rows.
    if (this._seeded && !changed.has('entryName') && key === this._rowsKey) return;
    this._seeded = true;
    this._rowsKey = key;
    this._rows = Object.entries(this.entry?.field_analyzers ?? {}).map(([name, analyzer]) => ({
      id: this._nextRowId++,
      name,
      analyzer,
    }));
  }

  private _emit(detail: NouveauSettingsChange): void {
    this.dispatchEvent(new CustomEvent<NouveauSettingsChange>('nouveau-settings-change', {
      detail,
      bubbles: true,
      composed: true,
    }));
  }

  /** A row whose name another row also has. A blank name is a draft, never a duplicate. */
  private _isDuplicate(row: FieldRow, rows = this._rows): boolean {
    const name = row.name.trim();
    return name !== '' && rows.some((r) => r !== row && r.name.trim() === name);
  }

  /**
   * Commit the rows and emit the map they stand for. A blank-name row is a draft: it is left out
   * and the rest still applies. A duplicate name is ambiguous, so nothing is emitted until it is
   * resolved (the rows are outlined and a message says so). An unchanged map isn't re-emitted,
   * so editing only a draft doesn't mark the editor dirty.
   */
  private _commitRows(rows: FieldRow[]): void {
    this._rows = rows;
    if (rows.some((r) => this._isDuplicate(r, rows))) return;
    // fromEntries, not assignment: a field named `__proto__` must stay an ordinary key.
    const map: Record<string, string> = Object.fromEntries(
      rows.filter((r) => r.name.trim() !== '').map((r) => [r.name.trim(), r.analyzer]),
    );
    const key = mapKey(map);
    if (key === this._rowsKey) return;
    this._rowsKey = key;
    this._emit({ field_analyzers: Object.keys(map).length === 0 ? null : map });
  }

  private _valueOf(e: Event): string {
    return (e.target as HTMLInputElement).value ?? '';
  }

  private _analyzerOptions(current: string | undefined) {
    const extra = current !== undefined && current !== '' && !NOUVEAU_ANALYZERS.includes(current) ? current : undefined;
    return html`${extra !== undefined ? html`<wa-option value=${extra}>${extra}</wa-option>` : nothing}
    ${NOUVEAU_ANALYZERS.map((a) => html`<wa-option value=${a}>${a}</wa-option>`)}`;
  }

  private _renderDefaultAnalyzer() {
    const current = this.entry?.default_analyzer;
    return html`
      <wa-select
        data-role="default-analyzer"
        label="Default analyzer"
        size="s"
        .value=${current ?? ''}
        ?disabled=${this.readOnly}
        @change=${(e: Event) => {
          const v = this._valueOf(e);
          this._emit({ default_analyzer: v === '' ? null : v });
        }}
      >
        <wa-option value="">(server default: standard)</wa-option>
        ${this._analyzerOptions(current)}
      </wa-select>
    `;
  }

  private _renderFieldRow(row: FieldRow) {
    const name = row.name.trim();
    return html`
      <div class="row" data-role="field-row" ?data-invalid=${this._isDuplicate(row)}>
        <wa-input
          data-role="field-name"
          label="Field name"
          size="s"
          placeholder="field name"
          .value=${row.name}
          ?disabled=${this.readOnly}
          @change=${(e: Event) => {
            const value = this._valueOf(e);
            this._commitRows(this._rows.map((r) => (r === row ? { ...r, name: value } : r)));
          }}
        ></wa-input>
        <wa-select
          data-role="field-analyzer"
          label=${name === '' ? 'Analyzer' : `Analyzer for ${name}`}
          size="s"
          .value=${row.analyzer}
          ?disabled=${this.readOnly}
          @change=${(e: Event) => {
            const analyzer = this._valueOf(e);
            this._commitRows(this._rows.map((r) => (r === row ? { ...r, analyzer } : r)));
          }}
        >
          ${this._analyzerOptions(row.analyzer)}
        </wa-select>
        ${this._renderRemoveField(row, name)}
      </div>
    `;
  }

  /** Icon-only, so the icon's label names the button. */
  private _renderRemoveField(row: FieldRow, name: string) {
    if (this.readOnly) return nothing;
    return html`<wa-button
      data-role="remove-field"
      size="s"
      appearance="plain"
      @click=${() => this._commitRows(this._rows.filter((r) => r !== row))}
      ><wa-icon
        name="xmark"
        label=${name === '' ? 'Remove field analyzer' : `Remove field analyzer for ${name}`}
      ></wa-icon
    ></wa-button>`;
  }

  private _renderAddField() {
    if (this.readOnly) return nothing;
    const add = () => {
      this._rows = [...this._rows, { id: this._nextRowId++, name: '', analyzer: DEFAULT_FIELD_ANALYZER }];
    };
    return html`<div>
      <wa-button data-role="add-field" size="s" appearance="outlined" @click=${add}>Add field</wa-button>
    </div>`;
  }

  private _renderFieldAnalyzers() {
    const duplicate = this._rows.some((r) => this._isDuplicate(r));
    return html`
      <div class="stack">
        ${repeat(this._rows, (r) => r.id, (r) => this._renderFieldRow(r))}
        ${duplicate
          ? html`<p class="warning" data-role="duplicate-fields">
              Two rows share a field name. Field-analyzer changes aren't applied until you rename or remove one.
            </p>`
          : nothing}
        ${this._renderAddField()}
      </div>
    `;
  }

  private _renderLucene() {
    const current = this.entry?.lucene_version;
    const effective = current ?? LEGACY_LUCENE;
    const saved = this.savedEntry;
    const rebuild = saved !== undefined && effective !== (saved.lucene_version ?? LEGACY_LUCENE);
    const unlisted = current !== undefined && !(LUCENE_VERSIONS as readonly number[]).includes(current);
    // Unset stays on offer while the saved entry lacks the key, so undoing a pick restores it.
    const offerUnset = current === undefined || (saved !== undefined && saved.lucene_version === undefined);
    return html`
      <div class="stack">
        <wa-select
          data-role="lucene-version"
          label="Lucene version"
          size="s"
          .value=${current === undefined ? '' : String(current)}
          ?disabled=${this.readOnly}
          @change=${(e: Event) => {
            const v = this._valueOf(e);
            this._emit({ lucene_version: v === '' ? null : (Number(v) as 9 | 10) });
          }}
        >
          ${offerUnset ? html`<wa-option value="">(not set: legacy 9)</wa-option>` : nothing}
          ${unlisted ? html`<wa-option value=${String(current)}>${String(current)}</wa-option>` : nothing}
          ${LUCENE_VERSIONS.map((v) => html`<wa-option value=${String(v)}>${String(v)}</wa-option>`)}
        </wa-select>
        ${effective === LEGACY_LUCENE
          ? html`<p class="note" data-role="lucene-legacy-hint">New indexes use Lucene 10; switching rebuilds the index.</p>`
          : nothing}
        ${rebuild
          ? html`<p class="warning" data-role="lucene-rebuild-warning">Saving rebuilds this index from scratch.</p>`
          : nothing}
      </div>
    `;
  }

  render() {
    // aria-hidden on the visible labels whose control carries the same name through WA's label,
    // so a screen reader reads it once. "Field analyzers" names a group, not one control.
    return html`
      <div class="settings">
        <span class="label" aria-hidden="true">Default analyzer</span>
        ${this._renderDefaultAnalyzer()}
        <span class="label">Field analyzers</span>
        ${this._renderFieldAnalyzers()}
        <span class="label" aria-hidden="true">Lucene version</span>
        ${this._renderLucene()}
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'cca-nouveau-settings': CcaNouveauSettings;
  }
}
