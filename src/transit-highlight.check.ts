import assert from 'node:assert/strict';
import { Color, createExpression } from '@maplibre/maplibre-gl-style-spec';
import { buildStyle, type StyleOptions } from './style';

const opts: StyleOptions = { theme: 'light', terrain: false, transit: true, bus: false, cycling: false, buildings3d: false, grid: false, labels: true, contours: false };
const style = (o: StyleOptions) => buildStyle(o, 'https://example.test/').layers.find(l => l.id === 'transit-line') as any;
const plain = style(opts), focused = style({ ...opts, selectedTransitLines: [7,9] });
const evaluate = (value: unknown, type: 'color' | 'number', line: number, zoom: number, mode = 'train') => {
  const result = createExpression(value as any, { type, 'property-type': 'data-driven', expression: { interpolated: true, parameters: ['zoom', 'feature'] } } as any);
  if (result.result !== 'success') throw new Error(JSON.stringify(result.value));
  const evaluated = result.value.evaluate({ zoom }, { type: 2, properties: { line, mode, color: '#00b800' } } as any);
  return type === 'color' && typeof evaluated === 'string' ? Color.parse(evaluated)! : evaluated;
};
const normalColor = Color.parse('#00b800')!.toString(), gray = Color.parse('#999999')!.toString();
assert.equal(evaluate(plain.paint['line-color'], 'color', 7, 15).toString(), normalColor);
assert.equal(evaluate(focused.paint['line-color'], 'color', 7, 15).toString(), normalColor);
assert.equal(evaluate(focused.paint['line-color'], 'color', 8, 15).toString(), gray);
assert.equal(evaluate(focused.paint['line-color'], 'color', 9, 15).toString(), normalColor);
for (const mode of ['train', 'bus']) for (const zoom of [11, 13, 15, 17, 18]) {
  const base = evaluate(plain.paint['line-width'], 'number', 7, zoom, mode);
  assert.equal(evaluate(focused.paint['line-width'], 'number', 7, zoom, mode), 2 * Number(base));
  assert.equal(evaluate(focused.paint['line-width'], 'number', 8, zoom, mode), base);
  assert.equal(evaluate(focused.paint['line-width'], 'number', 9, zoom, mode), 2 * Number(base));
}
assert.ok(Number(evaluate(focused.layout['line-sort-key'], 'number', 7, 15)) > Number(evaluate(focused.layout['line-sort-key'], 'number', 8, 15)));
assert.deepEqual(style({ ...opts, selectedTransitLines: [] }), plain);
const service = style({ ...opts, selectedTransitLines: [7] });
assert.equal(evaluate(service.paint['line-color'], 'color', 9, 15).toString(), gray);
console.log('transit highlight checks passed');
