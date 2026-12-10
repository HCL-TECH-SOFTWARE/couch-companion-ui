import { describe, expect, it } from 'vitest';
import { typescript as ts } from 'monaco-editor/languages/features/typescript/lib/typescriptServices.js';
import { libFileMap } from 'monaco-editor/languages/features/typescript/lib/lib.js';
import { NOUVEAU_INDEX_DECLARATIONS } from '../src/plugins/design-mgmt/nouveau-index-declarations.js';

const DECL = 'ts:nouveau-index.d.ts';
const FN = 'file:///index.js';

/** A TypeScript language service over one JS function, set up the way Monaco's JS worker is. `null` leaves the declarations out. */
function service(source: string, declarations: string | null = NOUVEAU_INDEX_DECLARATIONS) {
  const files: Record<string, string> = { [FN]: source };
  if (declarations !== null) files[DECL] = declarations;
  const text = (f: string) => files[f] ?? libFileMap[f] ?? libFileMap[`lib.${f}.d.ts`];
  return ts.createLanguageService({
    getScriptFileNames: () => Object.keys(files),
    getScriptVersion: () => '1',
    getScriptSnapshot: (f) => (text(f) === undefined ? undefined : ts.ScriptSnapshot.fromString(text(f))),
    // Monaco's rule: the suffix after the last '.', JavaScript otherwise (allowJs).
    getScriptKind: (f) => (f.slice(f.lastIndexOf('.') + 1) === 'ts' ? ts.ScriptKind.TS : ts.ScriptKind.JS),
    getCurrentDirectory: () => '',
    getCompilationSettings: () => ({ allowJs: true, allowNonTsExtensions: true, target: ts.ScriptTarget.Latest }),
    getDefaultLibFileName: () => 'lib.esnext.full.d.ts',
    fileExists: (f) => text(f) !== undefined,
    readFile: (f) => text(f),
  });
}

const completionsAtEnd = (source: string, declarations?: string | null) =>
  service(source, declarations).getCompletionsAtPosition(FN, source.length, undefined)?.entries ?? [];

describe('NOUVEAU_INDEX_DECLARATIONS (#101)', () => {
  it("offers exactly the four type literals inside index('", () => {
    const names = completionsAtEnd("function (doc) {\n  index('").map((e) => e.name).sort();
    expect(names).toEqual(['double', 'stored', 'string', 'text']);
  });

  it("without the declarations, index(' offers nothing", () => {
    expect(completionsAtEnd("function (doc) {\n  index('", null)).toEqual([]);
  });

  it('offers store inside the options object', () => {
    const names = completionsAtEnd("function (doc) {\n  index('text', 'title', doc.title, { ").map((e) => e.name);
    expect(names).toContain('store');
  });

  it('offers index as a global function', () => {
    const entry = completionsAtEnd('function (doc) {\n  ind').find((e) => e.name === 'index');
    expect(entry?.kind).toBe('function');
  });

  it('gives signature help that names and documents every parameter', () => {
    const source = "function (doc) {\n  index(";
    const help = service(source).getSignatureHelpItems(FN, source.length, undefined)!;
    expect(help.items).toHaveLength(1);
    const [item] = help.items;
    expect(item.parameters.map((p) => p.name)).toEqual(['type', 'name', 'value', 'options']);
    for (const p of item.parameters) expect(ts.displayPartsToString(p.documentation)).not.toBe('');
    expect(ts.displayPartsToString(item.parameters[0].displayParts)).toBe(
      'type: "text" | "string" | "double" | "stored"'
    );
    expect(ts.displayPartsToString(item.parameters[2].displayParts)).toBe('value: string | number');
    expect(ts.displayPartsToString(item.parameters[3].documentation)).toBe(
      'Set store: true to also return the value in search results.'
    );
  });

  it('is a valid declaration file', () => {
    const program = service('').getProgram()!;
    const file = program.getSourceFile(DECL)!;
    expect([...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)]).toEqual([]);
  });
});
