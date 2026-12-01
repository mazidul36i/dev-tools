import { describe, it, expect } from 'vitest';
import { sortKeysDeep, transformJson, type JsonTransformOptions } from './json-utils';

const base: JsonTransformOptions = { indent: '2', sortKeys: false, strip: true, detect: true };
const DOC = '{"b":1,"a":{"d":[{"z":1,"y":2}],"c":null}}';

describe('sortKeysDeep', () => {
  it('sorts keys at every level and keeps array order', () => {
    const sorted = sortKeysDeep(JSON.parse(DOC));
    expect(JSON.stringify(sorted)).toBe('{"a":{"c":null,"d":[{"y":2,"z":1}]},"b":1}');
    expect(sortKeysDeep([3, 1, 2])).toEqual([3, 1, 2]);
  });

  it('leaves primitives alone and keeps a "__proto__" key as data', () => {
    expect(sortKeysDeep('x')).toBe('x');
    expect(sortKeysDeep(null)).toBeNull();
    const sorted = sortKeysDeep(JSON.parse('{"__proto__":{"x":1},"a":2}')) as Record<string, unknown>;
    expect(Object.keys(sorted)).toEqual(['__proto__', 'a']);
    expect(Object.getPrototypeOf(sorted)).toBe(Object.prototype);
  });
});

describe('transformJson', () => {
  it('returns nothing for blank input', () => {
    expect(transformJson('format', '   ', base)).toEqual({ output: '', error: null });
  });

  it('formats with the chosen indent', () => {
    expect(transformJson('format', DOC, base).output).toBe(JSON.stringify(JSON.parse(DOC), null, 2));
    expect(transformJson('format', DOC, { ...base, indent: '4' }).output).toBe(JSON.stringify(JSON.parse(DOC), null, 4));
    expect(transformJson('format', DOC, { ...base, indent: 'tab' }).output).toBe(JSON.stringify(JSON.parse(DOC), null, '\t'));
  });

  it('sorts keys in every mode when asked', () => {
    const o = { ...base, sortKeys: true };
    const sorted = '{"a":{"c":null,"d":[{"y":2,"z":1}]},"b":1}';
    expect(transformJson('format', DOC, o).output).toBe(JSON.stringify(JSON.parse(sorted), null, 2));
    expect(transformJson('minify', DOC, o).output).toBe(sorted);
    expect(transformJson('stringify', DOC, o).output).toBe(JSON.stringify(sorted));
    expect(transformJson('parse', JSON.stringify(DOC), o).output).toBe(JSON.stringify(JSON.parse(sorted), null, 2));
    expect(transformJson('dto', 'User(name=Ann, id=1)', o).output).toBe('{\n  "id": 1,\n  "name": "Ann"\n}');
  });

  it('keeps key order when not sorting', () => {
    expect(transformJson('minify', DOC, base).output).toBe(DOC);
    expect(transformJson('stringify', DOC, base).output).toBe(JSON.stringify(DOC));
  });

  it('applies the indent to Parse and DTO output', () => {
    expect(transformJson('parse', JSON.stringify(DOC), { ...base, indent: '4' }).output).toBe(JSON.stringify(JSON.parse(DOC), null, 4));
    expect(transformJson('dto', 'User(id=1)', { ...base, indent: 'tab' }).output).toBe('{\n\t"id": 1\n}');
  });

  it('honours the DTO options', () => {
    expect(JSON.parse(transformJson('dto', 'User(id=1)', { ...base, strip: false }).output)).toEqual({ User: { id: 1 } });
    expect(JSON.parse(transformJson('dto', 'User(id=1)', { ...base, detect: false }).output)).toEqual({ id: '1' });
  });

  it('reports parse errors', () => {
    const r = transformJson('format', '{"a":', base);
    expect(r.output).toBe('');
    expect(r.error).toBeTruthy();
  });
});
