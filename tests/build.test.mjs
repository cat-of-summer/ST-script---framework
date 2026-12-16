// Автотесты сборки: node tests/build.test.mjs (после npm run build)
// ESM-сборка модуля не вшивает другие модули, а импортирует их ESM-файлы: в проекте класс один,
// и Mask.find видит маски, которые поставил app/datepicker. IIFE для CDN — самодостаточная.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const read = file => fs.readFileSync(path.join(dist, file), 'utf8');
const imports = file => [...read(file).matchAll(/from"(\.[^"]+)"/g)].map(m => m[1]);

let failed = 0, passed = 0;

function eq(actual, expected, label) {
    let a = JSON.stringify(actual), e = JSON.stringify(expected);
    if (a === e) { passed++; return; }
    failed++;
    console.error(`FAIL: ${label}\n  ожидалось: ${e}\n  получено:  ${a}`);
}

eq(imports('app/datepicker.esm.min.js'), ['../mask.esm.min.js'], 'app/datepicker импортирует mask, а не вшивает');
eq(imports('app/form.esm.min.js'), ['../core.esm.min.js'], 'app/form импортирует core');
eq(imports('loader.esm.min.js'), ['./core.esm.min.js'], 'путь от модуля верхнего уровня');
eq(imports('mask.esm.min.js'), [], 'модуль без зависимостей — без импортов');
eq(imports('merge.esm.min.js'), [], 'merge — без импортов');

{
    const url = file => path.join(dist, file).replace(/\\/g, '/').replace(/^(?=[A-Za-z]:)/, 'file:///');
    const merge = await import(url('merge.esm.min.js'));
    const core = await import(url('core.esm.min.js'));
    eq([typeof merge.deepMerge, merge.default === merge.deepMerge, typeof core.deepMerge, core.default.deepMerge === core.deepMerge],
        ['function', true, 'function', true], 'deepMerge: экспорт merge (default и именованный) и core (именованный и Core.deepMerge)');
    eq(merge.deepMerge({ a: { b: 1 } }, { a: { c: 2 } }), { a: { b: 1, c: 2 } }, 'deepMerge из dist сливает вглубь');
    // IIFE: глобальная функция deepMerge и Core.deepMerge.
    const { runInNewContext } = await import('vm');
    const ctx = {};
    runInNewContext(read('merge.min.js') + read('core.min.js') + ';globalThis.out = JSON.stringify([typeof deepMerge, Core.deepMerge({ a: { b: 1 } }, { a: { c: 2 } })])', ctx);
    eq(ctx.out, JSON.stringify(['function', { a: { b: 1, c: 2 } }]), 'IIFE: window.deepMerge и Core.deepMerge');
}

eq(read('app/datepicker.min.js').includes('insertReplacementText'), true, 'IIFE app/datepicker — с Mask внутри');
eq(/from"\./.test(read('app/datepicker.min.js')), false, 'IIFE — без импортов');

for (const file of ['app/datepicker.esm.min.js', 'app/form.esm.min.js', 'loader.esm.min.js']) {
    let error = null;
    try { await import(path.join(dist, file).replace(/\\/g, '/').replace(/^(?=[A-Za-z]:)/, 'file:///')); }
    catch (e) { error = e.message; }
    eq(error, null, `${file}: импорты разрешаются`);
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
