// Minimal YAML emitter for Clash Meta configs. Strings are emitted as JSON-quoted
// scalars (valid YAML double-quoted style), so no value can break the document.
// Copyright (c) 2026 DrFXAi. All rights reserved.

type V = string | number | boolean | null | undefined | V[] | { [k: string]: V };

const PLAIN_KEY = /^[A-Za-z_][A-Za-z0-9_\-]*$/;

function key(k: string): string {
  return PLAIN_KEY.test(k) ? k : JSON.stringify(k);
}

function scalar(v: V): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return JSON.stringify(v);
}

function isScalar(v: V): boolean {
  return v === null || v === undefined || typeof v !== 'object';
}

function emit(v: V, indent: number): string[] {
  const sp = '  '.repeat(indent);
  if (Array.isArray(v)) {
    if (!v.length) return [`${sp}[]`];
    const lines: string[] = [];
    for (const item of v) {
      if (isScalar(item)) lines.push(`${sp}- ${scalar(item)}`);
      else {
        const sub = emit(item, indent + 1);
        const first = sub[0].slice((indent + 1) * 2);
        lines.push(`${sp}- ${first}`, ...sub.slice(1));
      }
    }
    return lines;
  }
  if (v && typeof v === 'object') {
    const entries = Object.entries(v).filter(([, x]) => x !== undefined);
    if (!entries.length) return [`${sp}{}`];
    const lines: string[] = [];
    for (const [k, x] of entries) {
      if (isScalar(x)) lines.push(`${sp}${key(k)}: ${scalar(x)}`);
      else if (Array.isArray(x) && x.length === 0) lines.push(`${sp}${key(k)}: []`);
      else if (!Array.isArray(x) && Object.keys(x as object).length === 0) lines.push(`${sp}${key(k)}: {}`);
      else lines.push(`${sp}${key(k)}:`, ...emit(x, indent + 1));
    }
    return lines;
  }
  return [`${sp}${scalar(v)}`];
}

export function toYaml(v: V): string {
  return emit(v, 0).join('\n') + '\n';
}
export type YamlValue = V;
