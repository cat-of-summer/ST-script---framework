// Браузерные автотесты App, Modal, Uploader, Core, Cookie, Route, Shape, Glass, Loader, app/datepicker, destroy() и refresh() модулей: node tests/browser.test.mjs
// Нужен Playwright: стоит не в репозитории — путь к нему в PLAYWRIGHT_FROM (README, раздел Tests).
// Браузер — BROWSER=chromium (по умолчанию) | firefox | webkit; ONLY=подстрока имени — часть тестов.
// Модули грузятся из dist/ (IIFE-сборки), поэтому перед прогоном нужен npm run build.
// Страницы отдаются через page.route с фиктивного origin: History API и cookie работают.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url);
const playwright = require('playwright');

const ORIGIN = 'http://st.test';

let failed = 0, passed = 0;

function eq(actual, expected, label) {
    let a = JSON.stringify(actual), e = JSON.stringify(expected);
    if (a === e) { passed++; return; }
    failed++;
    console.error(`FAIL: ${label}\n  ожидалось: ${e}\n  получено:  ${a}`);
}

const browser = await playwright[process.env.BROWSER ?? 'chromium'].launch();
const context = await browser.newContext();
let html = '';

await context.route('**/*', route => {
    let url = new URL(route.request().url());
    if (url.pathname.startsWith('/dist/'))
        return route.fulfill({ path: path.join(root, url.pathname), contentType: 'text/javascript' });
    return route.fulfill({ body: html, contentType: 'text/html' });
});

// Ждёт условия, а не фиксированную паузу: анимации Modal идут через requestAnimationFrame,
// и в контейнере кадр может прийти позже любых разумных 200 мс. Предел - в шагах, а не по Date.now():
// clock.setFixedTime календаря останавливает часы всему контексту.
// idle() - переходы Toggle и Modal закончились: два кадра (клик и первый кадр перехода), затем ни у кого нет
// state="…ing". Вместо паузы на глаз: под нагрузкой кадры и таймеры переходов приходят позже.
const UNTIL = `<script>window.until = (fn, ms = 3000) => new Promise(r => { let left = ms / 10; let t = () => fn() || left-- <= 0 ? r() : setTimeout(t, 10); t(); });
    window.idle = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))).then(() => until(() => !document.querySelector('[state$="ing"]')));</script>`;

// Открывает страницу с разметкой body и подключёнными модулями.
async function open(body, modules = ['app'], url = '/', setup) {
    html = `<!doctype html><html><head><meta charset="utf-8">${UNTIL}${modules.map(m => `<script src="/dist/${m}.min.js"></script>`).join('')}</head><body>${body}</body></html>`;
    let page = await context.newPage();
    let errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
    await setup?.(page);
    await page.goto(ORIGIN + url);
    page.errors = errors;
    return page;
}

const tick = page => page.evaluate(() => new Promise(r => setTimeout(r, 30)));

// Зависший тест не держит весь прогон: через минуту он падает со своим именем.
const LIMIT = 60000;

// ONLY=подстрока — прогнать только тесты с ней в имени (например, ONLY="Toggle ").
async function test(name, fn) {
    if (process.env.ONLY && !name.includes(process.env.ONLY)) return;
    let timer;
    try {
        await Promise.race([fn(), new Promise((_, reject) => timer = setTimeout(() => reject(new Error(`не уложился в ${LIMIT / 1000} с`)), LIMIT))]);
    } catch (e) {
        failed++;
        console.error(`FAIL: ${name}\n  ${e.stack}`);
    } finally {
        clearTimeout(timer);
    }
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

await test('#if: ветка, показанная повторно, живая', async () => {
    let page = await open(`<st-app app="t"><div><button id="toggle" @click="on = !on">t</button>
        <p #if="on" id="yes" @click="count++">{{ count }}</p><p #else id="no">нет</p></div></st-app>`);
    await page.evaluate(() => App.create({ app: 't', on: true, count: 0 }));
    await tick(page);
    await page.click('#yes');
    await tick(page);
    eq(await page.textContent('#yes'), '1', '#if: первый показ');
    await page.click('#toggle'); await tick(page);
    eq(await page.textContent('#no'), 'нет', '#if: ветка #else');
    await page.click('#toggle'); await tick(page);
    await page.click('#yes'); await tick(page);
    eq(await page.textContent('#yes'), '2', '#if: повторный показ — клик и {{ }} работают');
    eq(page.errors, [], '#if: без ошибок');
    await page.close();
});

await test('#for на верхнем уровне шаблона', async () => {
    let page = await open(`<st-app app="t"><span #for="x in items" class="i">{{ x }}</span></st-app>`);
    await page.evaluate(() => App.create({ app: 't', items: ['a', 'b'] }));
    await tick(page);
    eq(await page.$$eval('.i', n => n.map(e => e.textContent)), ['a', 'b'], '#for верхнего уровня: первый рендер');
    await page.evaluate(() => document.querySelector('st-app').items.push('c'));
    await tick(page);
    eq(await page.$$eval('.i', n => n.map(e => e.textContent)), ['a', 'b', 'c'], '#for верхнего уровня: перерисовка');
    await page.close();
});

await test('#model="value" и методы remove()/append()', async () => {
    let page = await open(`<st-app app="t"><div><input id="in" #model="value">
        <button id="rm" @click="remove()">x</button><i id="out">{{ value }}|{{ log }}</i></div></st-app>`);
    await page.evaluate(() => App.create({ app: 't', value: 'a', log: '', remove() { this.log = 'removed'; } }));
    await tick(page);
    await page.fill('#in', 'hello');
    await page.click('#rm');
    await tick(page);
    eq(await page.textContent('#out'), 'hello|removed', '#model="value" пишет, remove() из конфига вызывается');
    eq(page.errors, [], '#model/remove: без ошибок');
    await page.close();
});

await test('нативные методы и методы с приватными полями в выражениях', async () => {
    let page = await open(`<st-app app="t"><div><b id="o">{{ getAttribute('app') }}</b>
        <button id="b" @click="dispatchEvent('ping', 1)">p</button></div></st-app>`);
    await page.evaluate(() => {
        App.create({ app: 't' });
        window.pinged = 0;
        document.querySelector('st-app').addEventListener('ping', e => window.pinged = e.detail);
    });
    await tick(page);
    await page.click('#b');
    eq([await page.textContent('#o'), await page.evaluate(() => window.pinged)], ['t', 1], 'getAttribute() и dispatchEvent() из шаблона');
    eq(page.errors, [], 'нативные методы: без ошибок');
    await page.close();
});

await test('App.extend сохраняет геттеры', async () => {
    let page = await open(`<st-app app="child"><b id="o">{{ double }}</b></st-app>`);
    await page.evaluate(() => {
        App.create({ app: 'base', n: 1, get double() { return this.n * 2; } });
        App.extend('base', { app: 'child', n: 5 });
    });
    await tick(page);
    eq(await page.textContent('#o'), '10', 'геттер наследника считается от его данных');
    await page.evaluate(() => document.querySelector('st-app').n = 7);
    await tick(page);
    eq(await page.textContent('#o'), '14', 'геттер наследника реактивен');
    await page.close();
});

await test('#model на select с опциями из #for', async () => {
    let page = await open(`<st-app app="t"><select id="s" #model="picked"><option #for="o in opts" value="{{ o }}">{{ o }}</option></select></st-app>`);
    await page.evaluate(() => App.create({ app: 't', opts: ['a', 'b', 'c'], picked: 'b' }));
    await tick(page);
    eq(await page.$eval('#s', s => s.value), 'b', 'select получает значение после опций');
    await page.evaluate(() => document.querySelector('st-app').opts.push('d'));
    await tick(page);
    eq(await page.$eval('#s', s => s.value), 'b', 'значение держится после перерисовки опций');
    await page.close();
});

await test('вложенный эффект не сбрасывает отслеживание внешнего', async () => {
    let page = await open(`<st-app app="t"><div><section #if="show"><i #for="x in items">{{ x }}</i></section></div></st-app>`);
    await page.evaluate(() => App.create({ app: 't', show: true, items: [1] }));
    await tick(page);
    // #if отслеживает show; после создания вложенного #for внешний эффект должен
    // продолжать отслеживание. Проверяем, что смена show после этого работает.
    await page.evaluate(() => document.querySelector('st-app').show = false);
    await tick(page);
    eq(await page.$$eval('section', n => n.length), 0, '#if с вложенным #for скрывается');
    await page.close();
});

await test('эффект: чтение после вложенного эффекта отслеживается', async () => {
    let page = await open(`<st-app app="t"><b id="o"></b></st-app>`);
    let result = await page.evaluate(async () => {
        App.create({ app: 't', a: 1, b: 1 });
        await new Promise(r => setTimeout(r, 30));
        let el = document.querySelector('st-app');
        let runs = 0;
        el.watch(() => { el.watch(() => el.a, () => {}); runs++; return el.b; }, () => {});
        el.b = 2;
        await new Promise(r => setTimeout(r, 30));
        return runs;
    });
    eq(result > 1, true, 'watch-геттер перезапускается по полю, прочитанному после вложенного watch');
    await page.close();
});

await test('перенос <st-app> по DOM сохраняет привязки', async () => {
    let page = await open(`<div id="a"><st-app app="t"><button id="b" @click="n++">{{ n }}</button></st-app></div><div id="c"></div>`);
    await page.evaluate(() => App.create({ app: 't', n: 0 }));
    await tick(page);
    await page.evaluate(() => document.querySelector('#c').append(document.querySelector('st-app')));
    await tick(page);
    await page.click('#b'); await tick(page);
    eq(await page.textContent('#b'), '1', 'перенос в той же задаче: клик работает');
    await page.evaluate(async () => {
        let el = document.querySelector('st-app');
        el.remove();
        await new Promise(r => setTimeout(r, 30));
        document.querySelector('#a').append(el);
    });
    await tick(page);
    await page.click('#b'); await tick(page);
    eq(await page.textContent('#b'), '2', 'возврат после очистки: компонент перерисован и живой');
    await page.close();
});

await test('поздняя подписка на rendered получает this', async () => {
    let page = await open(`<st-app app="t"><b>x</b></st-app>`);
    let result = await page.evaluate(async () => {
        App.create({ app: 't' });
        await new Promise(r => setTimeout(r, 50));
        let el = document.querySelector('st-app');
        let fromFn = await new Promise(r => el.addEventListener('rendered', function () { r(this === el); }));
        let fromObj = await new Promise(r => el.addEventListener('rendered', { handleEvent: e => r(e.type) }));
        return [fromFn, fromObj];
    });
    eq(result, [true, 'rendered'], 'this и handleEvent у поздней подписки');
    await page.close();
});

await test('toggleAttribute: нативная семантика и cycleAttribute', async () => {
    let page = await open(`<st-app app="t"><b>x</b></st-app>`);
    let result = await page.evaluate(async () => {
        App.create({ app: 't' });
        let el = document.querySelector('st-app');
        el.setAttribute('hidden', '');
        el.toggleAttribute('hidden', false);
        let afterFalse = el.hasAttribute('hidden');
        el.toggleAttribute('data-x');
        let afterToggle = el.getAttribute('data-x');
        el.cycleAttribute('data-m', 'a', 'b');
        let m1 = el.getAttribute('data-m');
        el.toggleAttribute('data-m', 'a', 'b');
        return [afterFalse, afterToggle, m1, el.getAttribute('data-m'), el.attrs.toggle('data-x', true), el.hasAttribute('data-x')];
    });
    eq(result, [false, '', 'a', 'b', true, true], 'toggleAttribute(name, false) снимает атрибут, строковый режим цикличен');
    await page.close();
});

await test('#key в #for сохраняет узлы и фокус', async () => {
    let page = await open(`<st-app app="t"><div><input #for="row in rows" #key="row.id" class="r" #model="row.name"></div></st-app>`);
    await page.evaluate(() => App.create({ app: 't', rows: [{ id: 1, name: 'a' }, { id: 2, name: 'b' }] }));
    await tick(page);
    await page.focus('.r >> nth=1');
    await page.keyboard.type('x');
    let before = await page.evaluate(() => { window.first = document.querySelector('.r'); return document.activeElement.value; });
    await page.evaluate(() => document.querySelector('st-app').rows.push({ id: 3, name: 'c' }));
    await tick(page);
    let after = await page.evaluate(() => [
        document.querySelectorAll('.r').length,
        document.querySelector('.r') === window.first,
        document.activeElement.classList.contains('r') && document.activeElement.value
    ]);
    eq([before, ...after], ['bx', 3, true, 'bx'], 'добавление строки не пересоздаёт остальные, фокус на месте');
    await page.evaluate(() => document.querySelector('st-app').rows.splice(0, 1));
    await tick(page);
    eq(await page.$$eval('.r', n => n.map(e => e.value)), ['bx', 'c'], 'удаление первой строки: порядок и значения');
    await page.close();
});

await test('#for без #key работает как раньше', async () => {
    let page = await open(`<st-app app="t"><ul><li #for="x in items" class="i">{{ $index }}:{{ x }}</li></ul></st-app>`);
    await page.evaluate(() => App.create({ app: 't', items: ['a', 'b'] }));
    await tick(page);
    await page.evaluate(() => document.querySelector('st-app').items.unshift('z'));
    await tick(page);
    eq(await page.$$eval('.i', n => n.map(e => e.textContent)), ['0:z', '1:a', '2:b'], '#for без ключа: unshift');
    await page.close();
});

await test('прокси стабильны: indexOf находит элемент', async () => {
    let page = await open(`<st-app app="t"><ul><li #for="item in items" class="i" @click="drop(item)">{{ item.n }}</li></ul></st-app>`);
    await page.evaluate(() => App.create({ app: 't', items: [{ n: 1 }, { n: 2 }, { n: 3 }], drop(item) { this.items.splice(this.items.indexOf(item), 1); } }));
    await tick(page);
    await page.click('.i >> nth=1');
    await tick(page);
    eq(await page.$$eval('.i', n => n.map(e => e.textContent)), ['1', '3'], 'indexOf(item) из шаблона');
    await page.close();
});

await test('метод в {{ }} не порождает лишних перерисовок', async () => {
    let page = await open(`<st-app app="t"><b id="o">{{ fmt(n) }}</b></st-app>`);
    let calls = await page.evaluate(async () => {
        window.calls = 0;
        App.create({ app: 't', n: 1, fmt(v) { window.calls++; return '#' + v; } });
        await new Promise(r => setTimeout(r, 50));
        let before = window.calls;
        document.querySelector('st-app').n = 2;
        await new Promise(r => setTimeout(r, 50));
        return window.calls - before;
    });
    eq([await page.textContent('#o'), calls], ['#2', 1], 'одно изменение — один вызов форматтера');
    await page.close();
});

await test('#html', async () => {
    let page = await open(`<st-app app="t"><div id="h" #html="raw"></div></st-app>`);
    await page.evaluate(() => App.create({ app: 't', raw: '<b>bold</b> {{ not }}' }));
    await tick(page);
    eq(await page.$eval('#h', e => e.innerHTML), '<b>bold</b> {{ not }}', '#html вставляет разметку как есть');
    await page.evaluate(() => document.querySelector('st-app').raw = '<i>x</i>');
    await tick(page);
    eq(await page.$eval('#h', e => e.innerHTML), '<i>x</i>', '#html реактивен');
    await page.close();
});

const settle = page => page.waitForTimeout(150);

await test('Вложенный App в inline-шаблоне родителя: копии из #for живые', async () => {
    // Оба App зарегистрированы до разбора разметки: ребёнок мог бы отрисоваться раньше,
    // чем родитель заберёт innerHTML в шаблон.
    let page = await open(`<script>
        App.create({ app: 'kid', on: false });
        App.create({ app: 'host', items: ['a', 'b'] });
    </script>
    <st-app app="host"><div class="row" #for="x in items" #key="x"><st-app app="kid" :label="{{ x }}">
        <button @click="on = !on"><span #if="on">ON</span><span #else>OFF</span></button><i>{{ label }}</i>
    </st-app></div></st-app>`);
    await settle(page);
    let rows = () => page.$$eval('.row', rows => rows.map(r => r.querySelector('button').textContent + r.querySelector('i').textContent));
    eq(await rows(), ['OFFa', 'OFFb'], 'вложенный: первая отрисовка');
    await page.click('.row:first-child button');
    await settle(page);
    eq(await rows(), ['ONa', 'OFFb'], 'вложенный: клик меняет только свою копию');
    await page.evaluate(() => document.querySelector('st-app[app=host]').items.push('c'));
    await settle(page);
    eq(await rows(), ['ONa', 'OFFb', 'OFFc'], 'вложенный: новая строка #for');
    eq(page.errors, [], 'вложенный: без ошибок');
    await page.close();
});

await test('#else-if/#else: неактивные ветки не вычисляются', async () => {
    let page = await open(`<st-app app="e"><div class="r" #for="r in rows"><b #if="r.kind == 1">{{ r.a.x }}</b><b #else-if="r.kind == 2">{{ r.b.y }}</b><b #else>-</b></div></st-app>`);
    await page.evaluate(() => App.create({ app: 'e', rows: [{ kind: 1, a: { x: 1 }, b: null }, { kind: 2, a: null, b: { y: 2 } }, { kind: 3 }] }));
    await settle(page);
    eq(await page.$$eval('.r', r => r.map(n => n.textContent)), ['1', '2', '-'], '#else-if: ветки');
    eq(page.errors, [], '#else-if: без ошибок вычисления');
    await page.close();
});

await test(':attr — тип из конфига, модификаторы, пустое значение', async () => {
    let page = await open(`<st-app app="c" :pin="0123" :port="8080" :opts='{"a":1}' :flag="false" :list.json="[1,2]" :n.number="5" :initial-count="7" :s.string="true" :extra="x"></st-app>`);
    let result = await page.evaluate(async () => {
        App.create({ app: 'c', pin: '', port: 0, opts: {}, flag: true, template: '<p>{{ pin }}</p>' });
        await new Promise(r => setTimeout(r, 100));
        let el = document.querySelector('st-app');
        let wait = () => new Promise(r => setTimeout(r, 30));
        let types = [el.pin, el.port, el.opts.a, el.flag, el.list.length, el.n, el.s, el.initialCount];
        el.setAttribute(':pin', ''); await wait();
        let cleared = el.pin;
        el.extra = null; await wait();
        return { types, cleared, extra: el.extra, attr: el.getAttribute(':extra'), text: el.textContent };
    });
    eq(result.types, ['0123', 8080, 1, false, 2, 5, 'true', 7], ':attr: приведение');
    eq(result.cleared, '', ':attr: сброс в пустую строку');
    eq([result.extra, result.attr], [null, ''], ':attr: null не превращается в пустую строку');
    eq(page.errors, [], ':attr: без ошибок');
    await page.close();
});

await test('nextTick: DOM обновлён после await', async () => {
    let page = await open(`<st-app app="n"><p>{{ count }}</p></st-app>`);
    let text = await page.evaluate(async () => {
        App.create({ app: 'n', count: 0 });
        await new Promise(r => setTimeout(r, 100));
        let el = document.querySelector('st-app');
        el.count = 5;
        let before = el.textContent.trim();
        await el.nextTick();
        return [before, el.textContent.trim()];
    });
    eq(text, ['0', '5'], 'nextTick');
    await page.close();
});

await test('@event.self на <st-app>: только события самого компонента', async () => {
    let page = await open(`<st-app app="outer"><p>{{ count }}</p><st-app app="inner" id="inner" @input.self="count++"><input id="field"></st-app></st-app>`);
    let counts = await page.evaluate(async () => {
        App.create({ app: 'inner', template: '' });
        App.create({ app: 'outer', count: 0 });
        let wait = () => new Promise(r => setTimeout(r, 100));
        await wait();
        let outer = document.querySelector('st-app[app=outer]');
        document.querySelector('#field').dispatchEvent(new Event('input', { bubbles: true }));
        let afterNative = outer.count;
        document.querySelector('#inner').dispatchEvent('input');
        return [afterNative, outer.count];
    });
    eq(counts, [0, 1], '.self: нативный input потомка не ловится');
    await page.close();
});

await test('Предупреждение о свойстве вне конфига — один раз', async () => {
    let page = await open(`<st-app app="w"><p>{{ loaded }} {{ n }}</p></st-app>`);
    await page.evaluate(async () => {
        App.create({ app: 'w', n: 0, setup() { this.loaded = 1; } });
        await new Promise(r => setTimeout(r, 100));
        document.querySelector('st-app').n++;
    });
    await settle(page);
    eq(page.errors.filter(e => e.includes('"loaded"')).length, 1, 'предупреждение один раз');
    await page.close();
});

// Ввод с клавиатуры, а не dispatchEvent: только у пользовательского события браузер
// выполняет микрозадачи между слушателями, и #if успевает убрать поле посреди рассылки.
await test('#if убирает поле при вводе - обработчики того же события срабатывают', async () => {
    let page = await open(`<st-app app="t"><div>
        <textarea #if="text === ''" id="ta" #model="text" @input="typed++"></textarea>
        <div #if="note === ''" @input="wrapped++"><input id="in" #model="note"></div>
        <p id="n">{{ typed }}:{{ wrapped }}</p></div></st-app>`);
    await page.evaluate(() => App.create({ app: 't', text: '', note: '', typed: 0, wrapped: 0 }));
    await tick(page);
    await page.focus('#ta');
    await page.keyboard.type('x');
    await page.focus('#in');
    await page.keyboard.type('y');
    await tick(page);
    eq(await page.textContent('#n'), '1:1', '@input на поле и на обёртке ветки вызваны');
    await page.close();
});

await test('checked, selected и value следуют за состоянием после действий пользователя', async () => {
    let page = await open(`<st-app app="t"><div>
        <input type="checkbox" id="cb" checked="{{ on }}"><button id="flip" @click="on = !on">f</button>
        <select id="s"><option value="a">a</option><option value="b" selected="{{ pick === 'b' }}">b</option></select>
        <input id="v" value="{{ name }}"></div></st-app>`);
    await page.evaluate(() => App.create({ app: 't', on: true, pick: '', name: 'a' }));
    await tick(page);
    await page.click('#cb');
    await page.click('#flip'); await tick(page);
    await page.click('#flip'); await tick(page);
    await page.selectOption('#s', 'a');
    await page.fill('#v', 'zzz');
    await page.evaluate(() => Object.assign(document.querySelector('st-app'), { pick: 'b', name: 'q' }));
    await tick(page);
    eq(await page.evaluate(() => [cb.checked, s.value, v.value]), [true, 'b', 'q'], 'свойства, а не только атрибуты');
    await page.close();
});

await test('#for и #if раньше атрибутов, стоящих перед ними', async () => {
    let page = await open(`<st-app app="t"><div><i class="{{ x }}" #for="x in items">{{ x }}</i>
        <b id="if" title="{{ label }}" #if="on">{{ label }}</b></div></st-app>`);
    await page.evaluate(() => App.create({ app: 't', items: ['a', 'b'], on: true, label: 'L' }));
    await tick(page);
    eq(await page.$$eval('i', n => n.map(e => e.className)), ['a', 'b'], 'class перед #for видит переменную цикла');
    eq(await page.getAttribute('#if', 'title'), 'L', 'атрибут перед #if живёт в ветке');
    eq(page.errors, [], 'порядок директив: без ошибок');
    await page.close();
});

await test('#class: объект, массив, сосуществование с class="{{ }}"', async () => {
    let page = await open(`<st-app app="t"><div>
        <b id="a" class="base {{ extra }}" #class="{ 'is-on': on, 'x y': both }">a</b>
        <b id="b" #class="[on && 'one', 'two']">b</b></div></st-app>`);
    await page.evaluate(() => App.create({ app: 't', on: true, both: false, extra: 'e1' }));
    await tick(page);
    let classes = () => page.evaluate(() => [a.className, b.className]);
    eq(await classes(), ['base e1 is-on', 'one two'], '#class: первый рендер');
    await page.evaluate(() => Object.assign(document.querySelector('st-app'), { on: false, both: true, extra: 'e2' }));
    await tick(page);
    eq(await classes(), ['base e2 x y', 'two'], '#class: снятие, пара имён и перезапись class');
    await page.close();
});

await test('#model: пустое числовое поле - null', async () => {
    let page = await open(`<st-app app="t"><input id="n" type="number" #model="n"></st-app>`);
    await page.evaluate(() => App.create({ app: 't', n: 5 }));
    await tick(page);
    await page.fill('#n', '');
    await tick(page);
    eq(await page.evaluate(() => document.querySelector('st-app').n), null, 'пустое поле');
    await page.fill('#n', '7');
    await tick(page);
    eq(await page.evaluate(() => document.querySelector('st-app').n), 7, 'число');
    await page.close();
});

await test('App.toRaw и App.snapshot', async () => {
    let page = await open(`<st-app app="t"><b>x</b></st-app>`);
    let result = await page.evaluate(async () => {
        let source = { list: [{ a: 1 }], when: new Date(0) };
        App.create({ app: 't', data: source, other: { b: 2 } });
        await new Promise(r => setTimeout(r, 30));
        let el = document.querySelector('st-app');
        el.data.list.push(el.other);
        let copy = App.snapshot(el.data);
        return [
            App.toRaw(el.data) === source,
            copy !== source && copy.list[1].b === 2,
            App.toRaw(copy.list[1]) === copy.list[1] && copy.list[1].__isReactive === undefined,
            copy.when === source.when,
            App.snapshot(5),
        ];
    });
    eq(result, [true, true, true, true, 5], 'toRaw - исходник, snapshot - копия без прокси');
    await page.close();
});

await test('helpers: конфиг и App.helpers, без перерисовки', async () => {
    let page = await open(`<st-app app="t"><div><b id="o">{{ F.up(name) }}|{{ G.tag(name) }}|{{ calls }}</b></div></st-app>`);
    await page.evaluate(() => {
        App.helpers({ G: { tag: s => `<${s}>` } });
        App.create({ app: 't', name: 'x', calls: 0, helpers: { F: { up: s => s.toUpperCase() } } });
    });
    await tick(page);
    eq(await page.textContent('#o'), 'X|<x>|0', 'helpers видны в шаблоне');
    await page.evaluate(() => document.querySelector('st-app').name = 'y');
    await tick(page);
    eq(await page.textContent('#o'), 'Y|<y>|0', 'шаблон перерисован по данным');
    eq(await page.evaluate(() => 'F' in document.querySelector('st-app')), false, 'helpers не становятся свойствами элемента');
    await page.close();
});

await test('#for с #key переносит строку, а не пересоздаёт', async () => {
    let page = await open(`<st-app app="t"><ul><li #for="row in rows" #key="row.id" class="r">
        <span class="t">{{ $index }}:{{ row.name }}</span>
        <button class="b" @click="row.name += '!'">+</button>
        <i #for="tag in row.tags" class="tag">{{ tag }}</i></li></ul></st-app>`);
    let result = await page.evaluate(async () => {
        let wait = () => new Promise(r => setTimeout(r, 30));
        App.create({ app: 't', rows: [{ id: 1, name: 'a', tags: ['x'] }, { id: 2, name: 'b', tags: [] }, { id: 3, name: 'c', tags: [] }] });
        await wait();
        let el = document.querySelector('st-app');
        let before = [...document.querySelectorAll('.r')];
        el.rows.unshift(el.rows.pop());
        await wait();
        let after = [...document.querySelectorAll('.r')];
        let same = after[1] === before[0] && after[2] === before[1] && after[0] === before[2];
        let text = after.map(r => r.querySelector('.t').textContent);
        // После переноса строка отслеживает новый путь: правка данных и клик доходят.
        el.rows[1].name = 'A';
        el.rows[1].tags.push('y');
        await wait();
        after[1].querySelector('.b').click();
        await wait();
        return [same, text, after[1].querySelector('.t').textContent, [...after[1].querySelectorAll('.tag')].map(t => t.textContent)];
    });
    eq(result, [true, ['0:c', '1:a', '2:b'], '1:A!', ['x', 'y']], 'узлы те же, $index и привязки обновлены');
    await page.close();
});

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------

await test('Modal: Esc закрывает только верхнее окно', async () => {
    let page = await open(``, ['modal']);
    let states = await page.evaluate(async () => {
        let wait = () => new Promise(r => setTimeout(r, 200));
        let a = new Modal({ content: '<div>a</div>' });
        let b = new Modal({ content: '<div>b</div>' });
        a.show(); await until(() => a.state === 'shown');
        b.show(); await until(() => b.state === 'shown');
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
        await until(() => b.state === 'hidden'); await wait();
        let first = [a.state, b.state];
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
        await until(() => a.state === 'hidden');
        return [...first, a.state];
    });
    eq(states, ['shown', 'hidden', 'hidden'], 'Esc: сначала верхнее, затем нижнее');
    await page.close();
});

await test('Modal: [action="close"], появившийся после создания', async () => {
    let page = await open(``, ['modal']);
    let state = await page.evaluate(async () => {
        let wait = () => new Promise(r => setTimeout(r, 200));
        let m = new Modal({ content: '<div></div>' });
        m.content.innerHTML = '<button action="close"><span id="in">x</span></button>';
        m.show(); await until(() => m.state === 'shown');
        document.querySelector('#in').click();
        await until(() => m.state === 'hidden');
        return m.state;
    });
    eq(state, 'hidden', 'делегированное закрытие');
    await page.close();
});

await test('Modal: show() сразу после hide() не теряется', async () => {
    let page = await open(``, ['modal']);
    let result = await page.evaluate(async () => {
        let wait = ms => new Promise(r => setTimeout(r, ms));
        let shows = [];
        let m = new Modal({ content: '<div></div>', duration: 0.1, on_show: d => shows.push(d) });
        m.show(1); await until(() => m.state === 'shown');
        m.hide();
        m.show(2);
        await until(() => shows.length === 2 && m.state === 'shown');
        return [m.state, shows];
    });
    eq(result, ['shown', [1, 2]], 'повторный show выполняется после закрытия');
    await page.close();
});

await test('Modal: hide() во время открытия не теряется', async () => {
    let page = await open(``, ['modal']);
    let result = await page.evaluate(async () => {
        let wait = ms => new Promise(r => setTimeout(r, ms));
        // Потерянный hide() не разрешает open(): тест падает, а не виснет.
        let within = p => Promise.race([p, wait(3000).then(() => 'timeout')]);
        let log = [];
        let m = new Modal({
            content: '<div></div>', duration: 0.1,
            on_show: d => log.push(`shown:${d}`), on_hide: d => log.push(`hidden:${d}`),
        });

        // До первого кадра: state ещё hidden.
        let first = m.open(1);
        let before = m.state;
        m.hide('a');
        let a = await within(first);
        let afterA = [m.state, document.body.style.position];

        // Во время showing.
        let second = m.open(2);
        await until(() => m.state === 'showing');
        m.hide('b');
        let b = await within(second);

        // Отложенный hide() отменяется последующим show(): окно остаётся открытым.
        m.show(3);
        await until(() => m.state === 'showing');
        m.hide('c');
        m.show(4);
        await until(() => m.state === 'shown');
        await wait(250);
        return [before, a, afterA, b, m.state, log];
    });
    eq(result, ['hidden', 'a', ['hidden', ''], 'b', 'shown',
        ['shown:1', 'hidden:a', 'shown:2', 'hidden:b', 'shown:3']],
        'hidden и showing: закрытие после shown со значением, show() отменяет отложенный hide()');
    await page.close();
});

await test('Modal: allow_interrupt - hide() во время showing прерывает открытие', async () => {
    let page = await open(``, ['modal']);
    let result = await page.evaluate(async () => {
        let wait = ms => new Promise(r => setTimeout(r, ms));
        // Потерянный hide() не разрешает open(): тест падает, а не виснет.
        let within = p => Promise.race([p, wait(3000).then(() => 'timeout')]);
        let log = [];
        let m = new Modal({
            content: '<div></div>', duration: 0.2, allow_interrupt: true,
            on_show: d => log.push(`shown:${d}`), on_hide: d => log.push(`hidden:${d}`),
        });
        let opened = m.open(1);
        await until(() => m.state === 'showing');
        m.hide('x');
        let value = await within(opened);
        // Кадры и таймер прерванного показа не возвращают окно в shown.
        await wait(400);
        return [value, m.state, m.modal.style.display, log];
    });
    eq(result, ['x', 'hidden', 'none', ['hidden:x']], 'открытие прервано без on_show, окно закрыто');
    await page.close();
});

await test('Modal: auto_close прошлого показа не закрывает следующий', async () => {
    let page = await open(``, ['modal']);
    let state = await page.evaluate(async () => {
        let wait = ms => new Promise(r => setTimeout(r, ms));
        let m = new Modal({ content: '<div></div>', auto_close: 1 });
        m.show(); await until(() => m.state === 'shown');
        m.hide(); await until(() => m.state === 'hidden');
        await wait(500);
        m.show(); await until(() => m.state === 'shown');
        await wait(600);
        return m.state;
    });
    eq(state, 'shown', 'таймер auto_close снят при закрытии');
    await page.close();
});

await test('Modal: цвет затемнения через CSS-переменную', async () => {
    let page = await open(`<style>modal-overlay { --modal-overlay-color: rgb(1, 2, 3); }</style>`, ['modal']);
    let color = await page.evaluate(() => {
        let m = new Modal({ content: '<div></div>' });
        m.modal.style.display = 'flex';
        return getComputedStyle(m.overlay).backgroundColor;
    });
    eq(color, 'rgb(1, 2, 3)', '--modal-overlay-color');
    await page.close();
});

await test('Modal: перерисовка App под курсором не закрывает окно', async () => {
    let page = await open(`<div id="box"><st-app app="m">
        <button id="swap" @click="on = !on"><span #if="on" class="i">A</span><span #else class="i">B</span></button>
        <button id="close" action="close" @click="on = !on"><span #if="on" class="c">A</span><span #else class="c">B</span></button>
    </st-app></div>`, ['app', 'modal']);
    let result = await page.evaluate(async () => {
        let wait = () => new Promise(r => setTimeout(r, 200));
        App.create({ app: 'm', on: false });
        await wait();
        let m = new Modal({ content: '#box' });
        m.show(); await until(() => m.state === 'shown');
        document.querySelector('#swap .i').click(); await wait();
        let afterSwap = [m.state, document.querySelector('#swap').textContent];
        document.querySelector('#close .c').click(); await until(() => m.state === 'hidden');
        return [...afterSwap, m.state];
    });
    eq(result, ['shown', 'A', 'hidden'], 'клик снаружи по composedPath');
    await page.close();
});

await test('Modal: open() разрешается значением hide(value), иначе null', async () => {
    let page = await open(`<button id="opener">o</button>`, ['modal']);
    let result = await page.evaluate(async () => {
        let m = new Modal({ content: '<div><button action="close" id="x">x</button><input id="in"></div>', duration: 0.05 });
        let opener = document.querySelector('#opener');
        opener.focus();
        let first = m.open('a');
        await until(() => m.state === 'shown');
        document.querySelector('#in').focus();
        m.hide({ ok: 1 });
        let value = await first;
        let focusBack = document.activeElement === opener;

        let second = m.open();
        await until(() => m.state === 'shown');
        document.querySelector('#x').click();
        let closed = await second;

        let third = m.open();
        await until(() => m.state === 'shown');
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
        return [value, focusBack, closed, await third];
    });
    eq(result, [{ ok: 1 }, true, null, null], 'значение, возврат фокуса, [action=close] и Esc');
    await page.close();
});

await test('Modal: события modal:* на содержимом', async () => {
    let page = await open(``, ['modal']);
    let log = await page.evaluate(async () => {
        let log = [];
        let m = new Modal({ content: '<div id="c"></div>' });
        ['show', 'shown', 'hide', 'hidden'].forEach(name =>
            document.addEventListener(`modal:${name}`, e => log.push(`${name}:${e.target.id}:${e.detail.data}`)));
        m.show(1); await until(() => m.state === 'shown');
        m.hide(2); await until(() => m.state === 'hidden');
        return log;
    });
    eq(log, ['show:c:1', 'shown:c:1', 'hide:c:2', 'hidden:c:2'], 'всплывают с данными');
    await page.close();
});

await test('Modal: blocking: false пропускает клики и Esc', async () => {
    let page = await open(`<button id="page" onclick="window.clicked = true" style="position:fixed;top:0;left:0;width:50px;height:50px">p</button>`, ['modal']);
    let result = await page.evaluate(async () => {
        let dialog = new Modal({ content: '<div>d</div>' });
        let toast = new Modal({ content: '<div>t</div>', blocking: false, overlay: false, close_by_esc: false, location: 'right bottom' });
        dialog.show(); await until(() => dialog.state === 'shown');
        toast.show(); await until(() => toast.state === 'shown');
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
        await until(() => dialog.state === 'hidden');
        let below = document.elementFromPoint(10, 10)?.id;
        return [dialog.state, toast.state, below, document.body.style.position];
    });
    eq(result, ['hidden', 'shown', 'page', ''], 'Esc закрывает окно под уведомлением, страница кликабельна');
    await page.close();
});

// ---------------------------------------------------------------------------
// Uploader
// ---------------------------------------------------------------------------

const uploaderMarkup = `<form id="f"><div id="up"><button type="button" add-button>add</button>
    <div files-list></div></div></form>`;

// Тестовый origin — http, не secure context: заодно проверяет, что Uploader работает без crypto.randomUUID.
const uploaderInit = () => new Uploader({
    target: '#up',
    input_name: 'FILES',
    entry: '<div file-item><span filename></span></div>',
});

const pick = async (page, name) => {
    let [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('[add-button]')]);
    await chooser.setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(name) });
    await tick(page);
};

await test('Uploader: кнопка не плодит input[type=file]', async () => {
    let page = await open(uploaderMarkup, ['uploader']);
    await page.evaluate(uploaderInit);
    await pick(page, 'a.txt');
    await pick(page, 'b.txt');
    let state = await page.evaluate(() => ({
        pickers: document.querySelectorAll('#up input[type=file]:not([name])').length,
        outside: document.querySelectorAll('body > input[type=file]').length,
        names: [...new FormData(document.querySelector('#f')).getAll('FILES[]')].map(f => f.name),
    }));
    eq(state, { pickers: 1, outside: 0, names: ['a.txt', 'b.txt'] }, 'один picker без name, файлы уходят по одному разу');
    eq(page.errors, [], 'Uploader: без ошибок');
    await page.close();
});

await test('Uploader: повторный выбор того же файла', async () => {
    let page = await open(uploaderMarkup, ['uploader']);
    await page.evaluate(uploaderInit);
    await pick(page, 'same.txt');
    await pick(page, 'same.txt');
    eq(await page.$$eval('[file-item] [filename]', els => els.map(e => e.textContent)), ['same.txt', 'same.txt'], 'change срабатывает дважды');
    await page.close();
});

await test('Uploader: элемент в target, <template entry>, события и clear()', async () => {
    let page = await open(`<form id="f"><div id="up"><button type="button" add-button>add</button>
        <div files-list><div file-item><span filename>old.txt</span><button type="button" delete-button>x</button>
        <input type="hidden" name="FILES" value="42"></div></div>
        <template entry><div file-item><span filename></span><button type="button" delete-button>x</button></div></template></div></form>`, ['uploader']);
    await page.evaluate(() => {
        window.log = [];
        let root = document.querySelector('#up');
        ['add', 'delete'].forEach(name => document.addEventListener(`uploader:${name}`, e =>
            log.push(`${name}:${e.target.id}:${(e.detail.files ?? [e.detail.file]).map(f => f.name).join(',')}`)));
        window.up = new Uploader({ target: root, input_name: 'FILES', entry: '[files-list] [file-item]' });
    });
    await pick(page, 'a.txt');
    let result = await page.evaluate(() => {
        let before = [...document.querySelectorAll('[file-item] [filename]')].map(e => e.textContent);
        up.clear();
        return {
            before,
            after: document.querySelectorAll('#up [files-list] [file-item]').length,
            removed: [...new FormData(document.querySelector('#f')).getAll('FILES_to_delete[]')],
            log,
        };
    });
    eq(result, {
        before: ['old.txt', 'a.txt'],
        after: 0,
        removed: ['42'],
        log: ['add:up:a.txt', 'delete:up:old.txt', 'delete:up:a.txt'],
    }, 'записи из шаблона, события всплывают, clear() убирает всё');
    eq(page.errors, [], 'Uploader с элементом: без ошибок');
    await page.close();
});

await test('Uploader: uploader:error с preventDefault() вместо alert', async () => {
    let page = await open(uploaderMarkup, ['uploader']);
    let dialogs = 0;
    page.on('dialog', d => { dialogs++; d.dismiss(); });
    await page.evaluate(() => {
        window.errors = [];
        document.addEventListener('uploader:error', e => { e.preventDefault(); errors.push(e.detail.error.code); });
        new Uploader({ target: '#up', input_name: 'FILES', limits: { file_size: 1 }, entry: '<div file-item><span filename></span></div>' });
    });
    await pick(page, 'big.txt');
    eq([await page.evaluate(() => errors), dialogs], [[1], 0], 'ошибка лимита ушла событием, alert не показан');
    await page.close();
});

// ---------------------------------------------------------------------------
// Core: copy, download
// ---------------------------------------------------------------------------

await test('Core.copy без Clipboard API и Core.download', async () => {
    let page = await open(`<input id="keep">`, ['core']);
    let result = await page.evaluate(async () => {
        // Тестовый origin — http, Clipboard API недоступен: проверяется запасной путь.
        let copied = null;
        document.addEventListener('copy', e => copied = document.getSelection().toString());
        document.querySelector('#keep').focus();
        let ok = await Core.copy('секрет');
        let clicks = [];
        let click = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () { clicks.push([this.download, this.href.slice(0, 5)]); };
        Core.download('abc', 'key.txt');
        HTMLAnchorElement.prototype.click = click;
        return [ok, copied, document.activeElement.id, clicks, document.querySelectorAll('textarea, a').length];
    });
    eq(result, [true, 'секрет', 'keep', [['key.txt', 'blob:']], 0], 'копирование, возврат фокуса, ссылка на blob убрана');
    await page.close();
});

// ---------------------------------------------------------------------------
// Cookie
// ---------------------------------------------------------------------------

await test('Cookie: симметричная сериализация', async () => {
    let page = await open(``, ['cookie']);
    let result = await page.evaluate(() => {
        Cookie.set('o', { a: 1 });
        Cookie.set('s', 'plain');
        Cookie.set('b', false);
        Cookie.set('forever', 1, { expires: Infinity });
        return [Cookie.get('o'), Cookie.get('s'), Cookie.get('b'), Cookie.get('forever'), document.cookie.includes('s=plain')];
    });
    eq(result, [{ a: 1 }, 'plain', false, 1, true], 'объект, строка, boolean, expires: Infinity');
    await page.close();
});

await test('Cookie.callback: записанный null не перезапускает колбэк', async () => {
    let page = await open(``, ['cookie']);
    let calls = await page.evaluate(async () => {
        let calls = 0;
        Cookie.callback('cb', () => calls++, { interval: 0.05, value: null });
        // Первый вызов - по условию; затем несколько интервалов, за которые повтора быть не должно.
        await until(() => calls);
        await new Promise(r => setTimeout(r, 300));
        return calls;
    });
    eq(calls, 1, 'колбэк один раз при interval и value: null');
    await page.close();
});

await test('Cookie.has: наличие, а не значение', async () => {
    let page = await open(``, ['cookie']);
    let result = await page.evaluate(() => {
        Cookie.set('empty', null);
        Cookie.set('flag', false);
        Cookie.set('имя', 1);
        let before = [Cookie.has('empty'), Cookie.has('flag'), Cookie.has('имя'), Cookie.has('fla'), Cookie.has('none')];
        Cookie.delete('flag');
        return [before, Cookie.has('flag')];
    });
    eq(result, [[true, true, true, false, false], false], 'null и false есть, префикс и удалённая - нет');
    await page.close();
});

// ---------------------------------------------------------------------------
// Route
// ---------------------------------------------------------------------------

// Первый разбор адреса (микрозадача), history.back() и смена location.hash асинхронны: под
// нагрузкой полного прогона popstate и hashchange приходят позже любой фиксированной паузы.
// Поэтому ждём записи в журнал, а не время.

await test('Route: history-режим', async () => {
    let page = await open(`<a id="l" href="/item/7?x=1">i</a><a id="ext" href="https://other.test/">o</a>`, ['route'], '/');
    let log = await page.evaluate(async () => {
        let log = [];
        let logged = n => until(() => log.length >= n);
        let r = new Route({ mode: 'history', not_found: p => log.push('404 ' + p) });
        r.get('/', () => log.push('home'));
        r.get('/item/{id}', id => log.push('item ' + id + ' ' + r.query.x));
        await logged(1);
        document.querySelector('#l').click();
        await logged(2);
        r.navigate('/nope');
        await logged(3);
        history.back();
        await logged(4);
        return [...log, location.pathname];
    });
    eq(log, ['home', 'item 7 1', '404 /nope', 'item 7 1', '/item/7'], 'старт, клик по ссылке, 404, назад');
    await page.close();
});

await test('Route: hash-режим', async () => {
    let page = await open(``, ['route'], '/#/a');
    let log = await page.evaluate(async () => {
        let log = [];
        let logged = n => until(() => log.length >= n);
        let r = new Route({ mode: 'hash' });
        r.get('/a', () => log.push('a'));
        r.get('/b/{n}', n => log.push('b' + n + r.query.q));
        await logged(1);
        r.navigate('/b/2?q=!');
        await logged(2);
        location.hash = '#/a';
        await logged(3);
        return log;
    });
    eq(log, ['a', 'b2!', 'a'], 'hash: старт, navigate с query, hashchange');
    await page.close();
});

await test('Route: static-режим разбирает адрес один раз', async () => {
    let page = await open(``, ['route'], '/x');
    let log = await page.evaluate(async () => {
        let log = [];
        let r = new Route({});
        r.get('/x', () => log.push('x'));
        await new Promise(r => setTimeout(r, 30));
        history.pushState(null, '', '/y');
        dispatchEvent(new PopStateEvent('popstate'));
        await new Promise(r => setTimeout(r, 30));
        return log;
    });
    eq(log, ['x'], 'static: без SPA-подписок');
    await page.close();
});

// ---------------------------------------------------------------------------
// Mask: группы и edit
// ---------------------------------------------------------------------------

const DATE_WHOLE = `new Mask({ target: '#d', mask: '{dd:00}.{mm:00}.{yyyy:0000}', placeholder: 'always',
    edit: 'whole', align: 'right', pad: '0',
    groups: { dd: { filler: 'ДД', min: 1, max: 31 }, mm: { filler: 'ММ', min: 1, max: 12 }, yyyy: { filler: 'ГГГГ', min: 1 } } })`;

const field = page => page.$eval('#d', d => [d.value, d.selectionStart, d.selectionEnd]);

async function open_mask(init) {
    let page = await open(`<input id="before"><input id="d"><input id="after">`, ['mask']);
    await page.evaluate(init);
    return page;
}

await test('Mask whole: клик выделяет группу целиком, набор как у input[type=date]', async () => {
    let page = await open_mask(DATE_WHOLE);
    await page.focus('#before');
    await page.keyboard.press('Tab');
    eq(await field(page), ['ДД.ММ.ГГГГ', 0, 2], 'Tab в поле выделяет первую группу');

    await page.keyboard.type('1');
    eq(await field(page), ['01.ММ.ГГГГ', 0, 2], '1 → 01, группа остаётся выделенной');
    await page.keyboard.type('2');
    eq(await field(page), ['12.ММ.ГГГГ', 3, 5], '12 → переход в ММ');
    await page.keyboard.type('3');
    eq(await field(page), ['12.03.ГГГГ', 6, 10], 'ММ: 3 → 03 сразу с переходом');
    await page.keyboard.type('2026');
    eq(await field(page), ['12.03.2026', 6, 10], 'год въезжает справа, остаётся выделенным');
    eq(await page.$eval('#d', d => d.state().groups), { dd: '12', mm: '03', yyyy: '2026' }, 'state().groups');
    eq(await page.$eval('#d', d => d.getAttribute('is_complete')), 'true', 'полная дата - complete');

    let box = await page.$eval('#d', d => { let r = d.getBoundingClientRect(); return [r.x, r.y, r.height]; });
    await page.mouse.click(box[0] + 12, box[1] + box[2] / 2);
    let [, s, e] = await field(page);
    eq([s, e], [0, 2], 'клик в ДД выделяет ДД целиком');
    await page.keyboard.type('5');
    eq(await field(page), ['05.03.2026', 3, 5], 'клик сбрасывает буфер: 5 → 05 и переход');
    await page.close();
});

await test('Mask whole: стрелки, Tab, ↑/↓, Backspace, вставка', async () => {
    let page = await open_mask(DATE_WHOLE);
    await page.focus('#d');
    await page.evaluate(() => document.querySelector('#d').set('12.12.2026'));
    await page.evaluate(() => document.querySelector('#d').setSelectionRange(0, 2));
    await page.keyboard.press('ArrowRight');
    eq(await field(page), ['12.12.2026', 3, 5], '→ на ММ');
    await page.keyboard.press('ArrowUp');
    eq(await field(page), ['12.01.2026', 3, 5], '↑ по кругу: 12 → 01');
    await page.keyboard.press('ArrowDown');
    eq((await field(page))[0], '12.12.2026', '↓ обратно: 01 → 12');
    await page.keyboard.press('Tab');
    eq(await field(page), ['12.12.2026', 6, 10], 'Tab на ГГГГ');
    await page.keyboard.press('Shift+Tab');
    eq(await field(page), ['12.12.2026', 3, 5], 'Shift+Tab назад на ММ');
    await page.keyboard.press('Backspace');
    eq(await field(page), ['12.ММ.2026', 3, 5], 'Backspace чистит группу целиком');
    await page.keyboard.press('Backspace');
    eq(await field(page), ['12.ММ.2026', 0, 2], 'Backspace по пустой группе - на предыдущую');
    await page.keyboard.press('ArrowLeft');
    eq((await field(page)).slice(1), [0, 2], '← с первой группы остаётся на ней');

    await page.keyboard.press('End');
    await page.keyboard.press('Tab');
    eq(await page.evaluate(() => document.activeElement.id), 'after', 'Tab с последней группы уводит из поля');

    await page.focus('#d');
    await page.$eval('#d', d => {
        let dt = new DataTransfer();
        dt.setData('text/plain', '01.02.2003');
        d.setSelectionRange(0, 2);
        d.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertFromPaste', dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    eq((await field(page))[0], '01.02.2003', 'вставка раскладывается по группам');
    eq(page.errors, [], 'без ошибок и предупреждений');
    await page.close();
});

await test('Mask end: каретка прижата к концу группы, частичное выделение → группа', async () => {
    let page = await open_mask(`new Mask({ target: '#d', mask: '{dd:00}.{mm:00}.{yyyy:0000}', placeholder: 'always',
        edit: 'end', filler: 'ДДММГГГГ' })`);
    await page.focus('#d');
    await page.evaluate(() => document.querySelector('#d').set('1203'));
    await page.$eval('#d', d => d.setSelectionRange(1, 1));
    await page.keyboard.type('5');
    eq((await field(page))[0], '12.03.5ГГГ', 'набор из середины ДД идёт с конца набранного');
    await page.$eval('#d', d => d.setSelectionRange(4, 5));
    await tick(page);
    eq((await field(page)).slice(1), [3, 5], 'частичное выделение ММ расширяется до ММ');
    await page.close();
});

await test('Mask free: набор без групп не изменился', async () => {
    let page = await open_mask(`new Mask({ target: '#d', mask: '00.00.0000', placeholder: 'always', filler: 'ДДММГГГГ' })`);
    await page.focus('#d');
    await page.keyboard.type('1203');
    eq(await field(page), ['12.03.ГГГГ', 6, 6], 'сквозной набор');
    await page.$eval('#d', d => d.setSelectionRange(7, 7));
    await page.keyboard.type('9');
    eq((await field(page))[0], '12.03.Г9ГГ', 'клик в середину ГГГГ пишет поверх ячейки');
    eq(page.errors, [], 'без ошибок и предупреждений');
    await page.close();
});

// ---------------------------------------------------------------------------
// Mask: несколько шаблонов, placeholder: 'typed', on_reject, события
// ---------------------------------------------------------------------------

const COLOR = `window.rejects = [];
new Mask({ target: '#d', mask: ['RAL 0000', 'NCS S 0000-{{[YRGBN]}}', 'NCS S 0000-{{[YRGB]}}00{{[YRGB]}}'],
    placeholder: 'typed',
    before_char: (input, { char }) => char.toUpperCase(),
    on_reject: (input, { char, reason }) => rejects.push(char + ':' + reason) })`;

// Чистое поле в фокусе, набор с клавиатуры, итог: значение, полнота, маска, пусто ли, отказы
async function type_color(page, keys) {
    await page.$eval('#d', d => { d.focus(); d.clear(); window.rejects = []; });
    await page.keyboard.type(keys);
    return page.$eval('#d', d => {
        let s = d.state();
        return [d.value, s.complete, s.mask_id, s.empty, rejects.join(' ')];
    });
}

await test('Mask: RAL/NCS - автовыбор шаблона, typed, отказы с причиной', async () => {
    let page = await open_mask(COLOR);
    let cases = {
        '1':            ['RAL 1', false, 0, false, ''],
        'r':            ['RAL ', false, 0, false, ''],
        'x':            ['', false, 0, true, 'X:slot'],
        'xx1':          ['RAL 1', false, 0, false, 'X:slot X:slot'],
        'ral1234':      ['RAL 1234', true, 0, false, ''],
        'n0500n':       ['NCS S 0500-N', true, 1, false, ''],
        'n2030b50g':    ['NCS S 2030-B50G', true, 2, false, ''],
        'n1050-y':      ['NCS S 1050-Y', true, 1, false, ''],
        'ncs s 0500-n': ['NCS S 0500-N', true, 1, false, ''],
        '12345':        ['RAL 1234', true, 0, false, '5:full'],
        's1080y90r':    ['NCS S 1080-Y90R', true, 2, false, ''],
        'ral1234x':     ['RAL 1234', true, 0, false, 'X:full'],
        'n1050y90rx':   ['NCS S 1050-Y90R', true, 2, false, 'X:full'],
        'n1050yq':      ['NCS S 1050-Y', true, 1, false, 'Q:full'],
        'n10a':         ['NCS S 10', false, 1, false, 'A:slot'],
        '1a':           ['RAL 1', false, 0, false, 'A:slot'],
        'n10 ':         ['NCS S 10', false, 1, false, ' :literal'],
    };
    for (let [keys, expected] of Object.entries(cases))
        eq(await type_color(page, keys), expected, `набор "${keys}"`);

    await type_color(page, 'n1050');
    eq(await page.$eval('#d', d => [d.value, d.state().skeleton]), ['NCS S 1050-', 'NCS S 1050-_'], 'разделитель сразу, skeleton - с заполнителем');

    for (let keys of ['1234', 'n12']) {
        await type_color(page, keys);
        for (let i = 0; i < 10; i++) await page.keyboard.press('Backspace');
        eq(await page.$eval('#d', d => [d.value, d.state().empty]), ['', true], `"${keys}" стирается до пустого поля`);
    }
    eq(page.errors, [], 'без ошибок и предупреждений');
    await page.close();
});

await test("Mask: 'always' с несколькими шаблонами переключает шаблон", async () => {
    let page = await open_mask(`new Mask({ target: '#d', mask: ['0000000000', '000000000000'], placeholder: 'always' })`);
    await page.focus('#d');
    await page.keyboard.type('123456789012');
    eq(await page.$eval('#d', d => [d.value, d.state().mask_id, d.state().complete]), ['123456789012', 1, true], 'ИНН 12 цифр');

    await page.$eval('#d', d => d.set_mask(['RAL 0000', 'NCS S 0000-{{[YRGBN]}}']));
    await page.$eval('#d', d => d.clear());
    await page.keyboard.type('N10');
    eq(await page.$eval('#d', d => d.value), 'NCS S 10__-_', 'буква уводит с первого шаблона на второй');
    await page.close();
});

await test('Mask: заполнитель-подсказка не принимается за дырку вне режима ячеек', async () => {
    let page = await open_mask(`new Mask({ target: '#d', mask: [{ pattern: 'NCS S 0000-{{[YRGB]}}', filler: '0000N' }] })`);
    await page.focus('#d');
    await page.keyboard.type('NCS S 1050N');
    eq(await page.$eval('#d', d => [d.value, d.state().skeleton]), ['NCS S 1050-', 'NCS S 1050-N'], 'N не встала в слот тона');
    await page.close();
});

await test('Mask: отказ не глотает следующий input, set() шлёт input', async () => {
    let page = await open_mask(`window.inputs = 0; new Mask({ target: '#d', mask: '0000' });
        document.querySelector('#d').addEventListener('input', () => inputs++)`);
    await page.focus('#d');
    await page.keyboard.type('x');
    eq(await page.evaluate(() => inputs), 0, 'отказ - события нет');
    await page.$eval('#d', d => { d.value = '12'; d.dispatchEvent(new Event('input', { bubbles: true })); });
    eq(await page.$eval('#d', d => d.raw()), '12', 'внешний input после отказа маска разобрала');

    await page.evaluate(() => { inputs = 0; let d = document.querySelector('#d'); d.set('34'); d.set('34'); d.clear(); });
    eq(await page.evaluate(() => inputs), 2, 'set() и clear() шлют input, повтор того же значения - нет');
    await page.close();

    page = await open(`<st-app app="t"><input id="d" #model="value"><i id="out">{{ value }}</i></st-app>`, ['app', 'mask']);
    await page.evaluate(() => App.create({ app: 't', value: '' }));
    await tick(page);
    await page.evaluate(() => { new Mask({ target: '#d', mask: '00.00' }); document.querySelector('#d').set('1203'); });
    await tick(page);
    eq(await page.textContent('#out'), '12.03', '#model видит set()');
    eq(page.errors, [], 'без ошибок');
    await page.close();
});

// ---------------------------------------------------------------------------
// destroy() и Select.refresh(): компоненты, которые живут меньше страницы (SPA)
// ---------------------------------------------------------------------------

// Слушатели на document/window считаются подменой addEventListener до загрузки модулей:
// снятый через AbortSignal слушатель больше не вызывается, а по счётчику видно, что
// повторные экземпляры не копятся.
const SPY = `<script>window.calls = { document: 0, window: 0 };
for (let [name, target] of [['document', document], ['window', window]]) {
    let add = target.addEventListener.bind(target);
    target.addEventListener = (type, fn, opts) => add(type, (...a) => { if (!opts?.signal?.aborted) window.calls[name]++; return fn(...a); }, opts);
}</script>`;

await test('Modal.destroy: контент на место, окно убрано, прокрутка возвращена', async () => {
    let page = await open(`<div style="height:3000px"><main id="home"><p id="before"></p><div id="m">окно</div><p id="after"></p></main></div>`, ['modal']);
    await page.evaluate(() => window.scrollTo(0, 500));
    let result = await page.evaluate(async () => {
        let modal = new Modal({ content: '#m', duration: 0 });
        let waiting = modal.open();
        await until(() => modal.state == 'shown');
        let locked = document.body.style.position;
        modal.destroy();
        return {
            locked,
            position: document.body.style.position,
            scroll: window.scrollY,
            order: [...document.querySelector('#home').children].map(el => el.id),
            modals: document.querySelectorAll('modal').length,
            owner: Modal.find('#m') === undefined,
            result: await waiting,
        };
    });
    eq(result, { locked: 'fixed', position: '', scroll: 500, order: ['before', 'm', 'after'], modals: 0, owner: true, result: null },
        'контент вернулся между соседями, окна нет, body и прокрутка как до показа, open() получил null');
    eq(page.errors, [], 'без ошибок');
    await page.close();
});

await test('Modal.destroy: триггеры и Esc больше не открывают окно', async () => {
    let page = await open(`<button id="t">open</button><div id="m">окно</div>`, ['modal']);
    let state = await page.evaluate(async () => {
        let modal = new Modal({ content: '#m', trigger: '#t', duration: 0 });
        modal.destroy();
        document.querySelector('#t').click();
        await new Promise(r => setTimeout(r, 50));
        return [modal.state, document.querySelectorAll('modal').length];
    });
    eq(state, ['hidden', 0], 'клик по триггеру после destroy ничего не делает');
    await page.close();
});

await test('Select.destroy: select на месте, document-слушатель снят, можно поднять заново', async () => {
    let page = await open(`${SPY}<form id="f"><select id="s" style="color: red"><option>a</option><option>b</option></select></form>`, ['select']);
    let result = await page.evaluate(() => {
        for (let i = 0; i < 3; i++) new Select({ target: '#s' }).destroy();
        let select = document.querySelector('#s');
        let before = { parent: select.parentElement.id, style: select.getAttribute('style'), containers: document.querySelectorAll('select-container').length };
        window.calls.document = 0;
        document.body.click();
        let after = window.calls.document;
        new Select({ target: '#s' });
        return { before, after, again: document.querySelectorAll('select-container').length, open: typeof select.open };
    });
    eq(result, { before: { parent: 'f', style: 'color: red', containers: 0 }, after: 0, again: 1, open: 'function' },
        'разметка и style вернулись, клик мимо не доходит до разобранных, повторный Select поднимается');
    eq(page.errors, [], 'без ошибок');
    await page.close();
});

await test('Select.refresh: пункты и триггер по новым option и значению', async () => {
    let page = await open(`<select id="s"><option value="1">один</option><option value="2">два</option></select>`, ['select']);
    let result = await page.evaluate(() => {
        let select = new Select({ target: '#s' });
        let el = document.querySelector('#s');
        el.add(new Option('три', '3'));
        el.value = '3';
        select.refresh();
        return {
            items: [...document.querySelectorAll('select-option')].map(o => o.textContent + (o.hasAttribute('selected') ? '*' : '')),
            trigger: document.querySelector('select-trigger').textContent,
        };
    });
    eq(result, { items: ['один', 'два', 'три*'], trigger: 'три' }, 'пункты пересобраны, выбран новый');
    await page.close();
});

await test('Toggle.destroy: hashchange и клики сняты', async () => {
    let page = await open(`${SPY}<button id="t" trigger target="#x">t</button><div id="x"></div>`, ['toggle']);
    let result = await page.evaluate(async () => {
        let toggle = new Toggle({ trigger: '#t', anchor: true, keep_history: true });
        toggle.destroy();
        window.calls.window = 0;
        location.hash = '#x';
        await new Promise(r => setTimeout(r, 50));
        document.querySelector('#t').click();
        await new Promise(r => setTimeout(r, 50));
        return { hashchange: window.calls.window, state: document.querySelector('#t').getAttribute('state'), api: typeof document.querySelector('#t').toggle };
    });
    eq(result, { hashchange: 0, state: 'inactive', api: 'undefined' }, 'после destroy нет реакции на hash и клик, методы с триггера сняты');
    await page.close();
});

await test('Validator.destroy и Mask.destroy: поле как до привязки', async () => {
    let page = await open(`<form id="f"><input id="i" type="number" maxlength="4" required></form>`, ['mask', 'validator']);
    let result = await page.evaluate(() => {
        let input = document.querySelector('#i');
        let mask = new Mask({ target: input, mask: '0000' });
        let validator = new Validator({ target: input });
        validator.check();
        let bound = { type: input.type, maxlength: input.getAttribute('maxlength'), state: input.getAttribute('state') };
        validator.destroy();
        mask.destroy();
        input.dispatchEvent(new Event('blur'));
        return {
            bound,
            type: input.type,
            maxlength: input.getAttribute('maxlength'),
            state: input.getAttribute('state'),
            api: [typeof input.raw, typeof input.check],
            rebind: (() => { new Mask({ target: input, mask: '00' }); new Validator({ target: input }); return true; })(),
        };
    });
    eq(result, {
        bound: { type: 'text', maxlength: null, state: 'invalid' },
        type: 'number', maxlength: '4', state: null, api: ['undefined', 'undefined'], rebind: true,
    }, 'type, maxlength и state вернулись, методы сняты, привязать можно заново');
    await page.close();
});

await test('Uploader.destroy: выбор файла снят, записи остались', async () => {
    let page = await open(`<div id="u"><div files-list><div file-item><span filename>a.pdf</span><input type="hidden" name="docs" value="1"><button type="button" delete-button>x</button></div></div><button type="button" add-button>+</button></div>`, ['uploader']);
    let result = await page.evaluate(() => {
        let uploader = new Uploader({ target: '#u', input_name: 'docs', entry: '[files-list] [file-item]' });
        uploader.destroy();
        document.querySelector('[delete-button]').click();
        return {
            pickers: document.querySelectorAll('#u > input[type=file]').length,
            items: document.querySelectorAll('[file-item]').length,
            owner: Uploader.find('#u') === undefined,
        };
    });
    eq(result, { pickers: 0, items: 1, owner: true }, 'поле выбора убрано, удаление больше не срабатывает');
    await page.close();
});

await test('Toggle anchor: history.state роутера сохраняется', async () => {
    let page = await open(`<button id="t" trigger target="#x">t</button><div id="x"></div>`, ['toggle']);
    let result = await page.evaluate(async () => {
        history.replaceState({ router: 1 }, '');
        new Toggle({ trigger: '#t', anchor: true });
        document.querySelector('#t').click();
        await until(() => location.hash == '#t');
        let replaced = [location.hash, history.state];
        return replaced;
    });
    eq(result, ['#t', { router: 1 }], 'хеш (id триггера) записан, состояние осталось');
    await page.close();
});

// ---------------------------------------------------------------------------
// Toggle: индикатор и доводка таба до видимости
// ---------------------------------------------------------------------------

// Лента 300px, шесть табов по 120px: видны два с половиной. Панели с id — якорь берёт id цели,
// чтобы родная прокрутка браузера к фрагменту (она ушла бы к панели) не подменяла доводку ленты.
function tabs({ bar = '', pill = 'transition: transform .3s, width .3s;', attrs = '', active = 0, outside = false, before = '', after = '' } = {}) {
    let buttons = [1, 2, 3, 4, 5, 6].map(i => `<button trigger data-t="t${i}" target="#p${i}"${i === active ? ' state="active"' : ''}>Таб ${i}</button>`).join('');
    let indicator = `<i id="pill"></i>`;
    return `<style>
        body { margin: 0; }
        #wrap { position: relative; width: 300px; }
        #bar { position: relative; display: flex; width: 300px; overflow-x: auto; ${bar} }
        #bar button { flex: 0 0 120px; height: 30px; margin: 0; padding: 0; border: 0; }
        #pill { position: absolute; left: 0; top: 0; height: 2px; width: var(--indicator-width); transform: translateX(var(--indicator-x)); ${pill} }
    </style>${before}<div id="wrap"><div id="bar"${attrs}>${buttons}${outside ? '' : indicator}</div>${outside ? indicator : ''}</div>
    ${[1, 2, 3, 4, 5, 6].map(i => `<section id="p${i}"${i === active ? ' state="active"' : ''}>${i}</section>`).join('')}${after}`;
}

// Хелперы страницы: видимость таба в ленте, совпадение отрисованной пилюли с табом, ожидание
// конца прокрутки (плавной в том числе).
const TABS_HELPERS = `<script>
    window.T = id => document.querySelector('[data-t="' + id.slice(1) + '"]') ?? document.querySelector(id);
    window.on = id => ['activating', 'active'].includes(T(id).getAttribute('state'));
    window.done = idle;
    window.bar = () => document.querySelector('#bar');
    window.fully = (id, pad = 0) => {
        let t = T(id).getBoundingClientRect(), b = bar().getBoundingClientRect();
        return t.left >= b.left + pad - 0.5 && t.right <= b.left + bar().clientWidth - pad + 0.5;
    };
    window.onPill = id => {
        let p = document.querySelector('#pill').getBoundingClientRect(), t = T(id).getBoundingClientRect();
        return Math.abs(p.left - t.left) < 1 && Math.abs(p.width - t.width) < 1;
    };
    window.frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    window.settled = async (el = bar()) => {
        let last = NaN, same = 0;
        for (let i = 0; i < 200 && same < 5; i++) {
            await new Promise(r => requestAnimationFrame(r));
            same = el.scrollLeft === last ? same + 1 : 0;
            last = el.scrollLeft;
        }
    };
</script>`;

// Клик мышью в видимую часть таба — как пользователь; Playwright page.click сам прокрутил бы ленту.
async function clickVisible(page, id) {
    let { x, y } = await page.evaluate(id => {
        let t = T(id).getBoundingClientRect(), b = bar().getBoundingClientRect();
        let left = Math.max(t.left, b.left), right = Math.min(t.right, b.left + bar().clientWidth);
        return { x: (left + right) / 2, y: t.top + t.height / 2 };
    }, id);
    await page.mouse.click(x, y);
}

await test('Toggle indicator: координаты с учётом прокрутки ленты', async () => {
    let page = await open(TABS_HELPERS + tabs({ pill: '' }), ['toggle']);
    let result = await page.evaluate(async () => {
        new Toggle({ trigger: '#bar [trigger]', group: 'radio', indicator: '#pill' });
        let pill = document.querySelector('#pill');
        let before = pill.getAttribute('state');
        bar().scrollLeft = 200;
        T('#t3').click();
        await frame();
        return {
            before,
            state: pill.getAttribute('state'),
            x: pill.style.getPropertyValue('--indicator-x'),
            width: pill.style.getPropertyValue('--indicator-width'),
            on: onPill('#t3'),
        };
    });
    eq(result, { before: 'inactive', state: 'active', x: '240px', width: '120px', on: true }, 'x — в координатах содержимого ленты, пилюля на табе');
    eq(page.errors, [], 'indicator: без ошибок');
    await page.close();
});

await test('Toggle indicator: ширина таба изменилась — пилюля подстроилась сразу', async () => {
    let page = await open(TABS_HELPERS + tabs({ pill: 'transition: transform 1s, width 1s;', active: 3 }), ['toggle']);
    let result = await page.evaluate(async () => {
        new Toggle({ trigger: '#bar [trigger]', group: 'radio', indicator: '#pill' });
        await frame();
        T('#t2').style.flexBasis = '160px';
        T('#t3').style.flexBasis = '150px';
        await frame();
        return { on: onPill('#t3'), x: document.querySelector('#pill').style.getPropertyValue('--indicator-x') };
    });
    eq(result, { on: true, x: '280px' }, 'ResizeObserver: без анимации, позиция и ширина новые');
    await page.close();
});

await test('Toggle indicator: лента меняет ширину, табы по центру — пилюля следует', async () => {
    let page = await open(TABS_HELPERS + `<style>#bar6 { position: relative; display: flex; justify-content: center; width: 100%; }
        #bar6 button { flex: 0 0 80px; } #pill { position: absolute; left: 0; width: var(--indicator-width); height: 2px; transform: translateX(var(--indicator-x)); transition: transform 1s; }</style>
        <div id="bar6"><button trigger id="a" state="active">a</button><button trigger id="b">b</button><i id="pill"></i></div>`, ['toggle']);
    await page.evaluate(() => new Toggle({ trigger: '#bar6 [trigger]', group: 'radio', indicator: '#pill' }));
    await page.setViewportSize({ width: 600, height: 400 });
    let on = await page.evaluate(async () => { await frame(); return onPill('#a'); });
    eq(on, true, 'ресайз окна: пилюля на табе без анимации');
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.close();
});

await test('Toggle indicator: первая расстановка без выезда из нуля', async () => {
    let page = await open(TABS_HELPERS + tabs({ pill: 'transition: transform 1s, width 1s;', active: 2 }), ['toggle']);
    let result = await page.evaluate(async () => {
        new Toggle({ trigger: '#bar [trigger]', group: 'radio', indicator: '#pill' });
        let now = onPill('#t2');
        await new Promise(r => requestAnimationFrame(r));
        return [now, onPill('#t2')];
    });
    eq(result, [true, true], 'сразу и на первом кадре пилюля уже на стартовом табе');
    await page.close();
});

await test('Toggle indicator: group true — закрыли последний, state="inactive"', async () => {
    let page = await open(TABS_HELPERS + tabs({ pill: '' }), ['toggle']);
    let result = await page.evaluate(async () => {
        new Toggle({ trigger: '#bar [trigger]', group: true, indicator: '#pill' });
        let pill = document.querySelector('#pill');
        T('#t1').click();
        await done();
        let opened = pill.getAttribute('state');
        T('#t1').click();
        await done();
        return [opened, pill.getAttribute('state'), pill.style.getPropertyValue('--indicator-x')];
    });
    eq(result, ['active', 'inactive', '0px'], 'гаснет на месте: координаты остались');
    await page.close();
});

await test('Toggle indicator: без группы — выключили текущий, пилюля к оставшемуся', async () => {
    let page = await open(TABS_HELPERS + tabs({ pill: '' }), ['toggle']);
    let result = await page.evaluate(async () => {
        new Toggle({ trigger: '#bar [trigger]', indicator: '#pill' });
        T('#t1').click();
        T('#t2').click();
        await done();
        let second = onPill('#t2');
        T('#t2').click();
        await done();
        return [second, onPill('#t1'), document.querySelector('#pill').getAttribute('state')];
    });
    eq(result, [true, true, 'active'], 'следует за последним, после выключения — к t1');
    await page.close();
});

await test('Toggle indicator: после destroy() не обновляется', async () => {
    let page = await open(TABS_HELPERS + tabs({ pill: '', active: 1 }), ['toggle']);
    let result = await page.evaluate(async () => {
        let toggle = new Toggle({ trigger: '#bar [trigger]', group: 'radio', indicator: '#pill' });
        await frame();
        toggle.destroy();
        T('#t1').style.flexBasis = '200px';
        await frame();
        return document.querySelector('#pill').style.getPropertyValue('--indicator-width');
    });
    eq(result, '120px', 'ResizeObserver отключён');
    await page.close();
});

await test('Toggle reveal: якорь при загрузке доводит таб, страница на месте', async () => {
    let page = await open(TABS_HELPERS + tabs({ after: '<div style="height:3000px"></div>' }), ['toggle'], '/#p6');
    let result = await page.evaluate(async () => {
        window.scrollTo(0, 0);
        new Toggle({ trigger: '#bar [trigger]', group: 'radio', anchor: true, indicator: '#pill' });
        await frame();
        return { scroll: bar().scrollLeft > 0, fully: fully('#t6'), state: on('#t6'), on: onPill('#t6'), y: window.scrollY };
    });
    eq(result, { scroll: true, fully: true, state: true, on: true, y: 0 }, 'reveal: false не мешает: якорь доводит всегда');
    await page.close();
});

await test('Toggle reveal: hashchange доводит таб (keep_history)', async () => {
    let page = await open(TABS_HELPERS + tabs({ active: 1 }), ['toggle']);
    let result = await page.evaluate(async () => {
        new Toggle({ trigger: '#bar [trigger]', group: 'radio', keep_history: true });
        history.pushState(null, '', '#p5');
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        await settled();
        return { fully: fully('#t5'), state: on('#t5') };
    });
    eq(result, { fully: true, state: true }, '«назад/вперёд» на таб за краем — таб в ленте виден');
    await page.close();
});

await test('Toggle reveal: стартовый активный таб из разметки виден', async () => {
    let page = await open(TABS_HELPERS + tabs({ active: 5 }), ['toggle']);
    let result = await page.evaluate(async () => {
        new Toggle({ trigger: '#bar [trigger]', group: 'radio', indicator: '#pill' });
        await frame();
        return [fully('#t5'), onPill('#t5')];
    });
    eq(result, [true, true], 'state="active" на пятом табе — лента прокручена к нему');
    await page.close();
});

await test('Toggle reveal: клик по частично видному табу — только при reveal: true', async () => {
    for (let reveal of [false, true]) {
        let page = await open(TABS_HELPERS + tabs({ active: 1 }), ['toggle']);
        await page.evaluate(reveal => new Toggle({ trigger: '#bar [trigger]', group: 'radio', reveal }), reveal);
        await clickVisible(page, '#t3');
        let result = await page.evaluate(async () => { await settled(); return { scroll: bar().scrollLeft, fully: fully('#t3') }; });
        eq(result, reveal ? { scroll: 60, fully: true } : { scroll: 0, fully: false }, `reveal: ${reveal}`);
        await page.close();
    }
});

await test('Toggle reveal: видимый целиком таб ленту не двигает, страница на месте', async () => {
    let page = await open(TABS_HELPERS + tabs({ active: 1, before: '<div style="height:200px"></div>', after: '<div style="height:3000px"></div>' }), ['toggle']);
    await page.evaluate(() => { window.scrollTo(0, 150); new Toggle({ trigger: '#bar [trigger]', group: 'radio', reveal: true }); });
    await clickVisible(page, '#t2');
    await clickVisible(page, '#t3');
    let result = await page.evaluate(async () => { await settled(); return { x: window.scrollX, y: window.scrollY, fully: fully('#t3') }; });
    eq(result, { x: 0, y: 150, fully: true }, 'прокрутилась только лента');
    await page.close();
});

await test('Toggle reveal: hover-меню не прокручивается под курсором', async () => {
    let page = await open(TABS_HELPERS + tabs(), ['toggle']);
    await page.evaluate(() => new Toggle({ trigger: '#bar [trigger]', action: 'hover', reveal: true }));
    let box = await page.evaluate(() => { let b = bar().getBoundingClientRect(); return { x: b.left + 270, y: b.top + 15 }; });
    await page.mouse.move(box.x, box.y);
    let result = await page.evaluate(async () => { await settled(); return [bar().scrollLeft, on('#t3')]; });
    eq(result, [0, true], 'наведение включило таб, лента на месте');
    await page.close();
});

await test('Toggle reveal: scroll-padding-inline — таб не уходит под стрелки', async () => {
    let page = await open(TABS_HELPERS + tabs({ bar: 'scroll-padding-inline: 40px;', active: 1 }), ['toggle']);
    await page.evaluate(() => new Toggle({ trigger: '#bar [trigger]', group: 'radio', reveal: true }));
    await clickVisible(page, '#t3');
    let right = await page.evaluate(async () => { await settled(); return fully('#t3', 40); });
    await page.evaluate(() => T('#t1').click());
    let left = await page.evaluate(async () => { await settled(); return fully('#t1', 40) || bar().scrollLeft === 0; });
    eq([right, left], [true, true], 'отступ 40px соблюдён с обеих сторон');
    await page.close();
});

await test('Toggle reveal: scroll-snap — после прилипания таб виден целиком', async () => {
    for (let align of ['start', 'center', 'end']) {
        let page = await open(TABS_HELPERS + tabs({ bar: `scroll-snap-type: x mandatory;`, active: 1, before: `<style>#bar button { scroll-snap-align: ${align}; }</style>` }), ['toggle']);
        await page.evaluate(() => new Toggle({ trigger: '#bar [trigger]', group: 'radio', reveal: true }));
        let seen = [];
        // Табы за краем ленты мышью не кликнуть — переключение из кода (как стрелки «вперёд/назад»).
        for (let id of ['#t3', '#t5', '#t2', '#t6', '#t1'])
            seen.push(await page.evaluate(async id => { T(id).click(); await settled(); return fully(id); }, id));
        eq(seen, [true, true, true, true, true], `snap-align: ${align}`);
        await page.close();
    }
});

await test('Toggle reveal: плавная прокрутка и быстрые клики подряд', async () => {
    let page = await open(TABS_HELPERS + tabs({ bar: 'scroll-behavior: smooth;', active: 1 }), ['toggle']);
    let result = await page.evaluate(async () => {
        new Toggle({ trigger: '#bar [trigger]', group: 'radio', reveal: true, indicator: '#pill' });
        for (let id of ['#t4', '#t5', '#t6']) {
            T(id).click();
            await new Promise(r => requestAnimationFrame(r));
        }
        let end = () => bar().scrollLeft === bar().scrollWidth - bar().clientWidth;
        await settled();
        // Пилюля доезжает CSS-переходом: ждём, пока встанет на таб, а не паузу на глаз.
        await until(() => fully('#t6') && onPill('#t6') && end());
        return { fully: fully('#t6'), on: onPill('#t6'), end: end() };
    });
    eq(result, { fully: true, on: true, end: true }, 'итог — последний таб, пилюля на нём');
    await page.close();
});

await test('Toggle reveal: ручная прокрутка между кликами не сбивается', async () => {
    let page = await open(TABS_HELPERS + tabs({ active: 1 }), ['toggle']);
    await page.evaluate(() => { new Toggle({ trigger: '#bar [trigger]', group: 'radio', reveal: true }); bar().scrollLeft = 150; });
    await clickVisible(page, '#t3');
    let result = await page.evaluate(async () => { await settled(); return bar().scrollLeft; });
    eq(result, 150, 'таб и так виден целиком — лента не дёрнулась');
    await page.close();
});

await test('Toggle reveal: RTL — доводка в нужную сторону, пилюля на табе', async () => {
    let page = await open(TABS_HELPERS + tabs({ attrs: ' dir="rtl"', pill: '', active: 1 }), ['toggle']);
    await page.evaluate(() => new Toggle({ trigger: '#bar [trigger]', group: 'radio', reveal: true, indicator: '#pill' }));
    let before = await page.evaluate(() => fully('#t3'));
    await clickVisible(page, '#t3');
    let result = await page.evaluate(async () => { await settled(); return { fully: fully('#t3'), on: onPill('#t3'), scroll: bar().scrollLeft }; });
    eq([before, result], [false, { fully: true, on: true, scroll: -60 }], 'ушла влево на 60px (scrollLeft отрицательный)');
    await page.close();
});

await test('Toggle reveal: вложенные прокрутки — двигается только лента', async () => {
    let page = await open(TABS_HELPERS + `<div id="outer" style="width:400px; overflow-x:auto"><div style="width:1200px">${tabs({ active: 1 })}</div></div>`, ['toggle']);
    await page.evaluate(() => new Toggle({ trigger: '#bar [trigger]', group: 'radio', reveal: true }));
    await page.evaluate(() => T('#t6').click());
    let result = await page.evaluate(async () => { await settled(); return { fully: fully('#t6'), outer: document.querySelector('#outer').scrollLeft }; });
    eq(result, { fully: true, outer: 0 }, 'внешняя область осталась на месте');
    await page.close();
});

await test('Toggle reveal: якорь на таб в закрытой модалке — доводка при открытии', async () => {
    let page = await open(TABS_HELPERS + `<div id="box">${tabs()}</div>`, ['modal', 'toggle'], '/#p6');
    let result = await page.evaluate(async () => {
        let modal = new Modal({ content: '#box' });
        new Toggle({ trigger: '#bar [trigger]', group: 'radio', anchor: true, indicator: '#pill' });
        let hidden = bar().scrollLeft;
        modal.show();
        await until(() => modal.state === 'shown');
        await frame();
        return { hidden, fully: fully('#t6'), on: onPill('#t6') };
    });
    eq(result, { hidden: 0, fully: true, on: true }, 'пока скрыто — ничего, после показа таб и пилюля на месте');
    await page.close();
});

await test('Toggle reveal: фокус с клавиатуры — без второго рывка', async () => {
    let page = await open(TABS_HELPERS + tabs({ active: 1 }), ['toggle']);
    await page.evaluate(() => new Toggle({ trigger: '#bar [trigger]', group: 'radio', reveal: true }));
    // Сколько Tab до таба, зависит от движка (Firefox сначала фокусирует документ).
    for (let i = 0; i < 10 && await page.evaluate(() => document.activeElement.dataset?.t) !== 't4'; i++)
        await page.keyboard.press('Tab');
    let focused = await page.evaluate(async () => { await settled(); return [document.activeElement.dataset.t, bar().scrollLeft, fully('#t4')]; });
    await page.keyboard.press('Enter');
    let after = await page.evaluate(async () => { await settled(); return [on('#t4'), bar().scrollLeft]; });
    eq([focused[0], focused[2], after[0], after[1]], ['t4', true, true, focused[1]], 'браузер прокрутил к фокусу, Enter ленту не двигает');
    await page.close();
});

await test('Toggle indicator: пилюля вне ленты следует за прокруткой без отставания', async () => {
    let page = await open(TABS_HELPERS + tabs({ outside: true, active: 2, pill: 'transition: transform 1s, width 1s;' }), ['toggle']);
    let result = await page.evaluate(async () => {
        new Toggle({ trigger: '#bar [trigger]', group: 'radio', indicator: '#pill' });
        await frame();
        bar().scrollTo({ left: 200, behavior: 'smooth' });
        let frames = [];
        for (let i = 0; i < 20; i++) {
            await new Promise(r => requestAnimationFrame(r));
            frames.push(onPill('#t2'));
        }
        return { off: frames.filter(x => !x).length, moved: bar().scrollLeft > 0 };
    });
    eq(result, { off: 0, moved: true }, 'на каждом кадре прокрутки пилюля на табе');
    await page.close();
});

// ---------------------------------------------------------------------------
// Form
// ---------------------------------------------------------------------------

const FORM = `<st-app app="form"><form action="/submit" method="post"><input name="name" id="name"><button id="send">→</button></form>
    <div form-done>Спасибо</div></st-app>`;

await test('Form.is_done: экран «Спасибо» после успеха, false после done(false)', async () => {
    let page = await open(FORM, ['app', 'app/form']);
    await page.evaluate(() => App.create(Form));
    await tick(page);
    let start = await page.evaluate(() => document.querySelector('st-app').is_done);
    await page.fill('#name', 'Иван');
    await page.click('#send');
    await page.evaluate(() => until(() => document.querySelector('st-app').is_done));
    let result = await page.evaluate(() => {
        let app = document.querySelector('st-app'), done = app.is_done;
        app.done(false);
        return [done, app.is_done];
    });
    eq([start, ...result], [false, true, false], 'is_done отражает слот');
    await page.close();
});

await test('Form.validate: словарь сливается через deepMerge, undefined не затирает, null снимает валидатор', async () => {
    let page = await open(FORM, ['app', 'app/form']);
    let result = await page.evaluate(async () => {
        App.create(Form);
        let app = document.querySelector('st-app');
        await until(() => app.form);
        let field = app.field('name'), wait = () => new Promise(r => setTimeout(r, 30)), seen = [];
        let state = () => (field.checkValidity(), field.validationMessage);

        app.validate({ name: f => f.value ? '' : 'A' });
        app.validate({ name: f => f.value == 'ok' ? '' : 'B' });
        await wait();
        field.value = 'x';
        seen.push(state(), Object.keys(app.validators));
        app.validate({ name: undefined });
        await wait();
        seen.push(state());
        app.validate({ name: null });
        await wait();
        seen.push(state(), field.checkValidity());
        return seen;
    });
    eq(result, ['B', ['name'], 'B', '', true], 'та же функция по ключу заменяется, undefined - нет, null снимает');
    eq(page.errors, [], 'без ошибок');
    await page.close();
});

await test('Form в модалке: рецепт с on_hide возвращает чистую форму', async () => {
    let page = await open(`<div id="box">${FORM}<button id="close" action="close">x</button></div>`, ['app', 'app/form', 'modal']);
    await page.evaluate(() => {
        App.create(Form);
        window.modal = new Modal({
            content: '#box',
            on_hide() {
                let form = this.content.querySelector('st-app');
                if (form.is_done) { form.done(false); form.reset(); }
            },
        });
        modal.show();
    });
    await page.evaluate(() => until(() => modal.state === 'shown'));
    await page.fill('#name', 'Иван');
    await page.click('#send');
    await page.evaluate(() => until(() => document.querySelector('st-app').is_done));
    await page.click('#close');
    await page.evaluate(() => until(() => modal.state === 'hidden'));
    let result = await page.evaluate(() => {
        let app = document.querySelector('st-app');
        return { done: app.is_done, form: app.form.hidden, value: app.field('name').value };
    });
    eq(result, { done: false, form: false, value: '' }, 'после закрытия — форма, поля пустые');
    await page.close();
});

// ---------------------------------------------------------------------------
// Shape
// ---------------------------------------------------------------------------

await test('Shape: svg-фон, клип, пересчёт при ресайзе и destroy', async () => {
    let page = await open(`<div id="c" style="width:200px;height:100px" shape="200 100 | M10 0H200V90L190 100H0V10Z"></div>`, ['shape']);
    let result = await page.evaluate(async () => {
        let shape = new Shape({ scale: 0 });
        let el = document.querySelector('#c');
        let first = [el.firstElementChild.getAttribute('class'), el.style.clipPath];
        el.style.width = '300px';
        await until(() => el.style.clipPath.includes('300'));
        let resized = el.style.clipPath;
        shape.destroy();
        return { first, resized, after: [el.querySelector('.shape-layer'), el.style.clipPath, Shape.find(el) === undefined] };
    });
    eq(result.first, ['shape-layer', 'path("M 10 0 L 200 0 L 200 90 L 190 100 L 0 100 L 0 10 Z")'], 'svg первым ребёнком, клип по пути');
    eq(result.resized, 'path("M 10 0 L 300 0 L 300 90 L 290 100 L 0 100 L 0 10 Z")', 'шире — вырезы того же размера у своих краёв');
    eq(result.after, [null, '', true], 'destroy: svg и клип сняты');
    eq(page.errors, [], 'без ошибок');
    await page.close();
});

await test('Shape: data-shape-ready ставится после расчёта, curves сохраняет кривые', async () => {
    let page = await open(`<div id="a" style="width:200px;height:100px" shape="200 100 | M0 100C0 20 200 20 200 100H0Z"></div><div id="b" style="width:200px;height:100px;display:none" shape="200 100 | M0 0H200V100H0Z"></div>`, ['shape']);
    let result = await page.evaluate(async () => {
        let before = document.querySelector('#a').hasAttribute('data-shape-ready');
        let flat = new Shape({ target: '#a', scale: 0 });
        let flatD = flat.elements[0].querySelector('path').getAttribute('d');
        let ready = document.querySelector('#a').hasAttribute('data-shape-ready');
        flat.destroy();
        let cleared = document.querySelector('#a').hasAttribute('data-shape-ready');
        let curved = new Shape({ target: '#a', scale: 0, curves: true });
        let curvedD = document.querySelector('#a path').getAttribute('d');
        new Shape({ target: '#b', scale: 0 });
        let hidden = document.querySelector('#b').hasAttribute('data-shape-ready');
        document.querySelector('#b').style.display = '';
        await until(() => document.querySelector('#b').hasAttribute('data-shape-ready'));
        return { before, flatD, ready, cleared, curvedD, hidden, shown: document.querySelector('#b').hasAttribute('data-shape-ready') };
    });
    eq([result.before, result.ready, result.cleared], [false, true, false], 'метка появляется после расчёта и уходит в destroy');
    eq(result.flatD, 'M0 100L200 100L0 100Z', 'без curves кривая - отрезок');
    eq(result.curvedD.includes('C'), true, 'curves: в пути есть кривая');
    eq([result.hidden, result.shown], [false, true], 'скрытый элемент готов после появления размера');
    await page.close();
});

await test('Shape: фигура брейкпоинта и смена атрибута', async () => {
    let page = await open(`<div id="c" style="width:100px;height:100px" shape="100 100 | M0 0H100V100H0Z" shape-md="100 100 | M20 0H100V100H0V20Z"></div>`, ['shape']);
    let result = await page.evaluate(async () => {
        new Shape({ scale: 0, breakpoints: { md: 1, lp: 100000 } });
        let el = document.querySelector('#c');
        let md = el.style.clipPath;
        el.setAttribute('shape-md', '100 100 | M0 0H80L100 20V100H0Z');
        await until(() => el.style.clipPath != md);
        return [md, el.style.clipPath];
    });
    eq(result, ['path("M 20 0 L 100 0 L 100 100 L 0 100 L 0 20 Z")', 'path("M 0 0 L 80 0 L 100 20 L 100 100 L 0 100 Z")'],
        'действует shape-md, новый атрибут перечитан');
    await page.close();
});

// ---------------------------------------------------------------------------
// Glass
// ---------------------------------------------------------------------------

// Где стоит фильтр: на линзе внутри слоя, на самом элементе или нигде. Преломляет только Chromium.
const GLASS = `<script>window.where = el => {
    let on = node => (node.style.backdropFilter || node.style.webkitBackdropFilter || '').replace('none', '');
    return on(el) ? 'self' : on(el.querySelector('.glass-layer').firstElementChild) ? 'lens' : 'off';
};
window.bends = /Chrom(e|ium)\\//.test(navigator.userAgent);
window.frames = async count => { while (count--) await new Promise(r => requestAnimationFrame(r)); };</script>`;

await test('Glass: линза в слое, у обрезанного элемента фильтр на нём самом, destroy возвращает стили', async () => {
    let page = await open(`${GLASS}<div id="a" glass style="width:200px;height:100px;border-radius:20px"></div>
        <div id="b" glass style="width:200px;height:100px;clip-path:polygon(50% 0,100% 100%,0 100%);backdrop-filter:blur(3px)"></div>`, ['glass']);
    let result = await page.evaluate(async () => {
        let [a, b] = document.querySelectorAll('[glass]'), before = b.getAttribute('style');
        let glass = new Glass();
        let state = [a, b].map(el => [where(el), el.hasAttribute('data-glass-ready'), el.firstElementChild.className]);
        let contour = b.querySelector('path').getAttribute('d');
        let map = !bends || [a, b].every(el => el.querySelector('feImage').getAttribute('href').startsWith('data:image/png'));
        let found = Glass.find(a) === glass;
        glass.destroy();
        return { state, contour, map, found, after: [a, b].map(el => [el.children.length, el.hasAttribute('data-glass-ready'), Glass.find(el) === undefined]),
            style: b.style.cssText, before: Object.assign(document.createElement('i'), { style: before }).style.cssText };
    });
    eq(result.state, [['lens', true, 'glass-layer'], ['self', true, 'glass-layer']], 'фильтр на линзе и на обрезанном элементе');
    eq(result.contour, 'M100 0L200 100L0 100Z', 'контур граней — по clip-path');
    eq([result.map, result.found], [true, true], 'карта построена, экземпляр находится');
    eq(result.after, [[0, false, true], [0, false, true]], 'destroy: слой, метка и владелец сняты');
    eq(result.style, result.before, 'destroy: свои стили элемента вернулись');
    eq(page.errors, [], 'без ошибок');
    await page.close();
});

await test('Glass: вне экрана и под обрезкой предка фильтр снят, кадры не идут', async () => {
    let page = await open(`${GLASS}<div id="a" glass style="width:200px;height:100px"></div><div style="height:4000px"></div>
        <div id="b" glass style="width:200px;height:100px"></div>
        <div style="position:fixed;right:0;bottom:0;width:50px;height:50px;overflow:hidden"><div id="c" glass style="position:absolute;left:900px;width:40px;height:40px"></div></div>`, ['glass']);
    let result = await page.evaluate(async () => {
        let [a, b, c] = document.querySelectorAll('[glass]'), log = [];
        new Glass({ on_show: el => log.push('+' + el.id), on_hide: el => log.push('-' + el.id) });
        await until(() => where(c) == 'off');
        let top = [a, b, c].map(where), untouched = b.hasAttribute('data-glass-ready');
        scrollTo(0, document.documentElement.scrollHeight);
        await until(() => where(b) == 'lens' && where(a) == 'off');
        let bottom = [a, b, c].map(where);
        b.style.display = 'none';
        await until(() => where(b) == 'off');
        await frames(3);
        // Ни одно стекло не видно: модуль не просит кадров и не меряет раскладку.
        let calls = 0, raf = requestAnimationFrame, rect = Element.prototype.getBoundingClientRect;
        window.requestAnimationFrame = fn => { calls++; return raf(fn); };
        Element.prototype.getBoundingClientRect = function () { calls++; return rect.call(this); };
        await new Promise(r => setTimeout(r, 300));
        window.requestAnimationFrame = raf;
        Element.prototype.getBoundingClientRect = rect;
        scrollTo(0, 0);
        await until(() => where(a) == 'lens');
        return { top, untouched, bottom, calls, back: where(a), log: log.filter(x => !x.endsWith('c')) };
    });
    eq(result.top, ['lens', 'off', 'off'], 'стекло только у видимого');
    eq(result.untouched, false, 'за экраном ничего не считается');
    eq(result.bottom, ['off', 'lens', 'off'], 'прокрутка переключает');
    eq(result.calls, 0, 'не видно ни одного — нет ни кадров, ни замеров');
    eq(result.back, 'lens', 'вернулось на экран — стекло снова есть');
    eq([...result.log].sort(), ['+a', '+a', '+b', '-a', '-b'], 'on_show и on_hide');
    await page.close();
});

await test('Glass: форма следит за Shape, размером, стилем и атрибутами', async () => {
    let page = await open(`${GLASS}<div id="c" glass style="width:200px;height:100px" shape="200 100 | M10 0H200V90L190 100H0V10Z"></div>`, ['shape', 'glass']);
    let result = await page.evaluate(async () => {
        let el = document.querySelector('#c'), draws = [];
        let glass = new Glass({ on_draw: (el, d) => draws.push(d) });
        let plain = where(el);
        let shape = new Shape({ scale: 0 });
        await until(() => where(el) == 'self');
        let clipped = draws.at(-1).replace(/ (?=[A-Z])|(?<=[A-Z]) /g, '');
        el.style.width = '300px';
        await until(() => draws.at(-1).includes('300'));
        let wide = draws.at(-1).includes('300');
        el.setAttribute('glass-blur', '7');
        await until(() => el.style.backdropFilter.includes('blur(7px)') || el.style.webkitBackdropFilter?.includes('blur(7px)'));
        let blur = /blur\(7px\)/.test(el.style.cssText);
        await frames(3);
        // Своя запись в style не будит модуль по кругу.
        let count = draws.length;
        await frames(10);
        let calm = draws.length == count;
        shape.destroy();
        await until(() => where(el) == 'lens');
        return { plain, clipped, wide, blur, calm, back: where(el) };
    });
    eq([result.plain, result.back], ['lens', 'lens'], 'без Shape — линза в слое');
    eq(result.clipped, 'M10 0L200 0L200 90L190 100L0 100L0 10Z', 'контур взят из clip-path, который поставил Shape');
    eq([result.wide, result.blur, result.calm], [true, true, true], 'размер и атрибут перечитаны, лишних перерисовок нет');
    eq(page.errors, [], 'без ошибок');
    await page.close();
});

await test('Glass: свой контур, брейкпоинт, refresh и clone', async () => {
    let page = await open(`${GLASS}<div id="host"><div class="g" style="width:200px;height:100px" glass-shape="100 100 | M0 0H100V100Z" glass-shape-md="circle(20px at 50% 50%)" glass-refract="false"></div></div>
        <div id="d" style="width:100px;height:100px"></div>`, ['glass']);
    let result = await page.evaluate(async () => {
        let draws = [];
        let glass = new Glass({ target: '.g', breakpoints: { md: 100000 }, depth: 5, on_draw: (el, d) => draws.push(d) });
        let stretched = draws.at(-1), el = document.querySelector('.g');
        let flat = !/url/.test(el.querySelector('.glass-layer > div').style.cssText.replace(/mask[^;]*;/g, ''));
        let copy = glass.clone({ target: '#d', breakpoints: { lp: 10 } });
        let params = [copy.params.depth, copy.params.breakpoints];
        copy.destroy();
        document.querySelector('#host').innerHTML = '<div class="g" style="width:50px;height:50px" glass-shape-md="circle(20px at 50% 50%)"></div>';
        glass.refresh();
        let fresh = document.querySelector('.g');
        let taken = [glass.elements.length, glass.elements[0] === fresh, Glass.find(el) === undefined];
        glass.destroy();
        new Glass({ target: '.g', breakpoints: { md: 1 }, on_draw: (el, d) => draws.push(d) });
        return { stretched, flat, params, taken, circle: draws.at(-1) };
    });
    eq(result.stretched, 'M0 0H200V100Z', 'фигура тянется под размер элемента');
    eq(result.flat, true, 'glass-refract="false" — без SVG-фильтра');
    eq(result.params, [5, { lp: 10 }], 'clone: параметры общие, шкала брейкпоинтов заменена');
    eq(result.taken, [1, true, true], 'refresh отпускает ушедшие и берёт новые');
    eq(result.circle, 'M5 25A20 20 0 1 1 45 25A20 20 0 1 1 5 25Z', 'glass-shape-<брейкпоинт> и значение clip-path');
    eq(page.errors, [], 'без ошибок');
    await page.close();
});

// ---------------------------------------------------------------------------
// app/datepicker
// ---------------------------------------------------------------------------

const DATEPICKER = `<st-app app="form"><form>
    <label for="d">Дата</label>
    <st-app app="datepicker" id="single" :name="date" :input-id="d" :min="2026-01-01" :max="2026-12-31"></st-app>
    <st-app app="datepicker" id="range" :name="period" :range="true" :value="2026-10-12/2026-10-15"></st-app>
</form></st-app>
<st-app app="datepicker" id="inline" :inline="true"></st-app>`;

async function datepicker() {
    // Дата зафиксирована: «сегодня» в тестах всегда 2026-10-15, иначе сетка открывается на текущем месяце.
    let page = await open(DATEPICKER, ['app', 'app/form', 'app/datepicker'], '/', p => p.clock.setFixedTime(new Date('2026-10-15T12:00:00')));
    await page.evaluate(async () => {
        App.create(Form);
        App.create(Datepicker);
        window.changes = [];
        document.addEventListener('datepicker:change', e => changes.push([e.target.id, e.detail.value]));
        // Готов — когда отработал rendered: календари внутри формы монтируются после неё.
        await until(() => [...document.querySelectorAll('st-app[app=datepicker]')].every(el => el._mask));
        // Сетка без значения открывается на сегодняшнем месяце: листаем к октябрю 2026, чтобы тест не зависел от даты.
        for (let el of document.querySelectorAll('#single, #inline')) el.go((2026 - el.year) * 12 + 10 - el.month);
    });
    return page;
}

const form_data = page => page.evaluate(() => Object.fromEntries(new FormData(document.querySelector('form'))));

await test('datepicker: начальное значение, ISO в форме, сетка', async () => {
    let page = await datepicker();
    eq(await form_data(page), { date: '', period_from: '2026-10-12', period_to: '2026-10-15' }, 'скрытые поля с ISO, видимые без name');
    eq(await page.evaluate(() => [...document.querySelectorAll('#range .datepicker__input')].map(i => i.value)),
        ['12.10.2026', '15.10.2026'], 'видимые поля в ДД.ММ.ГГГГ');
    eq(await page.evaluate(() => [
        document.querySelector('#range .datepicker__caption').textContent,
        document.querySelectorAll('#range .datepicker__day--in-range').length,
        document.querySelector('label[for=d]').control?.matches('[datepicker-from]'),
    ]), ['Октябрь 2026', 2, true], 'месяц значения, диапазон в сетке, label for');
    eq(page.errors, [], 'без ошибок');
    await page.close();
});

await test('datepicker: набор с клавиатуры и проверка', async () => {
    let page = await datepicker();
    let check = () => page.evaluate(() => [document.querySelector('#d').validationMessage, document.querySelector('input[name=date]').value]);
    await page.type('#d', '31022026');
    eq(await check(), ['Такой даты нет', ''], '31.02 — ошибка, значения нет');
    await page.fill('#d', '');
    await page.type('#d', '18102025');
    eq(await check(), ['Дата не раньше 01.01.2026', ''], 'раньше min — ошибка');
    await page.fill('#d', '');
    await page.type('#d', '18102026');
    eq(await check(), ['', '2026-10-18'], 'верная дата — ISO в скрытом поле');
    eq(await page.evaluate(() => document.querySelector('#single .datepicker__day--selected')?.textContent), '18', 'и выбрана в сетке');
    eq(await page.evaluate(() => changes.filter(c => c[0] == 'single').at(-1)), ['single', '2026-10-18'], 'datepicker:change');
    await page.close();
});

await test('datepicker: выбор в сетке, диапазон, закрытие', async () => {
    let page = await datepicker();
    await page.click('#single .datepicker__toggle');
    eq(await page.evaluate(() => document.querySelector('#single .datepicker__popup').hidden), false, 'открыт по кнопке');
    await page.click('#single .datepicker__day[aria-label="5 октября 2026"]');
    eq(await page.evaluate(() => [document.querySelector('#d').value, document.querySelector('#single .datepicker__popup').hidden]),
        ['05.10.2026', true], 'одиночная дата: значение и закрытие');

    await page.click('#range .datepicker__toggle');
    await page.click('#range .datepicker__day[aria-label="20 октября 2026"]');
    eq(await page.evaluate(() => document.querySelector('#range .datepicker__popup').hidden), false, 'диапазон: после начала открыт');
    await page.click('#range .datepicker__day[aria-label="8 октября 2026"]');
    eq(await form_data(page), { date: '2026-10-05', period_from: '2026-10-08', period_to: '2026-10-20' }, 'конец раньше начала — меняются местами');

    await page.click('#range .datepicker__toggle');
    await page.keyboard.press('Escape');
    eq(await page.evaluate(() => [document.querySelector('#range .datepicker__popup').hidden, document.activeElement.className]),
        [true, 'datepicker__toggle'], 'Escape закрывает, фокус на кнопке');
    await page.click('#range .datepicker__toggle');
    await page.click('label[for=d]', { position: { x: 1, y: 1 } });
    eq(await page.evaluate(() => document.querySelector('#range .datepicker__popup').hidden), true, 'клик мимо закрывает');
    await page.close();
});

await test('datepicker: inline, reset формы, value из кода', async () => {
    let page = await datepicker();
    await page.click('#inline .datepicker__day[aria-label="10 октября 2026"]');
    eq(await page.evaluate(() => [document.querySelector('#inline').value, document.activeElement.getAttribute('aria-label')]),
        ['', '10 октября 2026'], 'inline: выбор ещё не значение, фокус на дне');
    await page.click('#inline .datepicker__apply');
    eq(await page.evaluate(() => document.querySelector('#inline').value), '2026-10-10', '"Выбрать" — значение');

    await page.click('#range .datepicker__toggle');
    await page.click('#range .datepicker__day[aria-label="20 октября 2026"]');
    await page.click('#range .datepicker__day[aria-label="22 октября 2026"]');
    await page.evaluate(() => document.querySelector('form').reset());
    await page.waitForFunction(() => document.querySelector('#range [datepicker-from]').value == '12.10.2026');
    eq(await form_data(page), { date: '', period_from: '2026-10-12', period_to: '2026-10-15' }, 'reset — начальное значение');

    await page.evaluate(() => { document.querySelector('#single').value = '2026-03-08'; });
    await page.waitForFunction(() => document.querySelector('#d').value == '08.03.2026');
    eq(await page.evaluate(() => document.querySelector('#single .datepicker__caption').textContent), 'Март 2026', 'value из кода перерисовывает');
    await page.close();
});

// ---------------------------------------------------------------------------
// Обратная связь 1.5.0: опции App.create, #attr, #model с массивами, #key по объекту,
// updated и refresh() модулей в динамическом DOM
// ---------------------------------------------------------------------------

await test('App.create: зарезервированная опция не того типа — ошибка с подсказкой', async () => {
    let page = await open(``);
    let result = await page.evaluate(() => {
        let error = config => { try { App.create(config); return null; } catch (e) { return [e.name, e.message]; } };
        App.create({ app: 'base', template: '<p></p>' });
        return [
            error({ app: 'routes', events: [] }),
            error({ app: 'h', helpers: 'x' }),
            error({ app: 's', setup: {} }),
            error({ app: 'ok', events: { click() {} }, helpers: {}, template: '', setup() {} }),
            (() => { try { App.extend('base', { app: 'ext', events: [] }); return null; } catch (e) { return e.name; } })(),
        ];
    });
    eq(result, [
        ['TypeError', 'App.create("routes"): "events" - обработчики { имя: функция }, получен массив. Если это данные, переименуйте поле'],
        ['TypeError', 'App.create("h"): "helpers" - объект { имя: значение }, получен string. Если это данные, переименуйте поле'],
        ['TypeError', 'App.create("s"): "setup" - функция, получен object. Если это данные, переименуйте поле'],
        null,
        'TypeError',
    ], 'массив в events, строка в helpers, объект в setup; верный конфиг проходит; extend проверяется');
    await page.close();
});

await test('Предупреждение о свойстве с именем опции — подсказка переименовать', async () => {
    let page = await open(`<st-app app="w"><p>{{ events }}</p></st-app>`);
    await page.evaluate(async () => {
        App.create({ app: 'w', setup() { this.events = [1]; } });
        await new Promise(r => setTimeout(r, 100));
    });
    eq(page.errors.filter(e => e.includes('"events" занято опцией App.create')).length, 1, 'причина в тексте предупреждения');
    await page.close();
});

await test('#attr: объект и #attr.имя, булевы, aria, живое свойство, снятие', async () => {
    let page = await open(`<st-app app="t">
        <button id="b" #attr="{ disabled: busy, 'aria-selected': on, title: hint }">b</button>
        <input id="c" type="checkbox" #attr.checked="on">
        <i id="x" #attr="extra"></i>
        <svg id="s" #attr="{ viewBox: box }"></svg></st-app>`);
    let read = () => page.evaluate(() => {
        let b = document.querySelector('#b'), c = document.querySelector('#c');
        return [b.hasAttribute('disabled'), b.getAttribute('aria-selected'), b.getAttribute('title'), c.checked,
            document.querySelector('#x').getAttribute('data-x'), document.querySelector('#s').getAttribute('viewBox')];
    });
    await page.evaluate(() => App.create({ app: 't', busy: true, on: false, hint: 'h', extra: { 'data-x': 1 }, box: '0 0 10 10' }));
    await tick(page);
    eq(await read(), [true, 'false', 'h', false, '1', '0 0 10 10'], 'начальные значения; aria false — строкой; регистр имени у svg сохранён');
    await page.click('#c');
    await page.evaluate(async () => {
        let app = document.querySelector('st-app');
        app.on = true; await app.nextTick();
        app.on = false; app.busy = false; app.hint = null; app.extra = {};
        await app.nextTick();
    });
    eq(await read(), [false, 'false', null, false, null, '0 0 10 10'], 'после клика пользователя checked следует за данными; null и пропавшее имя снимают атрибут');
    eq(page.errors, [], 'без ошибок');
    await page.close();
});

await test('#model: select multiple — массив, опции из #for', async () => {
    let page = await open(`<st-app app="t"><select id="m" multiple #model="picked"><option #for="o in opts" value="{{ o }}">{{ o }}</option></select></st-app>`);
    await page.evaluate(() => App.create({ app: 't', opts: ['a', 'b', 'c'], picked: ['b', 'c'] }));
    await tick(page);
    let selected = () => page.$eval('#m', s => [...s.selectedOptions].map(o => o.value));
    eq(await selected(), ['b', 'c'], 'выбор из массива после отрисовки опций');
    await page.evaluate(() => document.querySelector('st-app').opts.push('d'));
    await tick(page);
    eq(await selected(), ['b', 'c'], 'выбор держится после перерисовки опций');
    await page.selectOption('#m', ['a', 'd']);
    await tick(page);
    eq(await page.evaluate(() => App.snapshot(document.querySelector('st-app').picked)), ['a', 'd'], 'выбор пользователя — массив');
    await page.close();
});

await test('#model: группа чекбоксов — массив значений, одиночный остаётся boolean', async () => {
    let page = await open(`<st-app app="t"><input #for="v in all" type="checkbox" class="g" value="{{ v }}" #model="tags"><input id="one" type="checkbox" #model="agree"></st-app>`);
    await page.evaluate(() => App.create({ app: 't', all: ['x', 'y', 'z'], tags: ['y'], agree: false }));
    await tick(page);
    let checked = () => page.$$eval('.g', n => n.map(e => e.checked));
    eq(await checked(), [false, true, false], 'отмечены значения из массива');
    await page.click('.g >> nth=0');
    await page.click('.g >> nth=1');
    await page.click('#one');
    await tick(page);
    let app = await page.evaluate(() => { let a = document.querySelector('st-app'); return [App.snapshot(a.tags), a.agree]; });
    eq([await checked(), ...app], [[true, false, false], ['x'], true], 'клики меняют массив; одиночный флажок — boolean');
    await page.close();
});

await test('#key по объекту: строки без id переносятся при сортировке', async () => {
    let page = await open(`<st-app app="t"><div><input #for="row in rows" #key="row" class="r" #model="row.name"></div></st-app>`);
    await page.evaluate(() => App.create({ app: 't', rows: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] }));
    await tick(page);
    await page.focus('.r >> nth=0');
    await page.keyboard.type('!');
    let result = await page.evaluate(async () => {
        let app = document.querySelector('st-app');
        let before = [...document.querySelectorAll('.r')];
        app.rows.reverse();
        app.rows.push({ name: 'new' });
        await new Promise(r => setTimeout(r, 30));
        let after = [...document.querySelectorAll('.r')];
        return [after[2] === before[0], after[0] === before[2], after.map(e => e.value), document.activeElement === before[0]];
    });
    eq(result, [true, true, ['c', 'b', 'a!', 'new'], true], 'те же узлы, фокус на месте, новая строка без ключа-поля');
    eq(page.errors, [], 'без предупреждений о дублях');
    await page.close();
});

await test('метод в {{ }} перерисовывается по реактивным полям, которые читает', async () => {
    let page = await open(`<st-app app="t"><b id="o">{{ shown('rules') }}</b></st-app>`);
    await page.evaluate(() => App.create({ app: 't', query: '', rules: ['ab', 'bc'], shown(key) { return this[key].filter(r => r.includes(this.query)).join(','); } }));
    await tick(page);
    let first = await page.textContent('#o');
    await page.evaluate(() => { document.querySelector('st-app').query = 'c'; });
    await tick(page);
    eq([first, await page.textContent('#o')], ['ab,bc', 'bc'], 'изменение query перерисовывает вызов');
    await page.close();
});

await test('updated: после прохода перерисовки, не до rendered', async () => {
    let page = await open(`<st-app app="t"><b>{{ n }}</b></st-app>`);
    let result = await page.evaluate(async () => {
        let events = [];
        App.create({ app: 't', n: 0, events: { rendered() { events.push('rendered'); }, updated() { events.push('updated:' + this.querySelector('b').textContent); } } });
        await new Promise(r => setTimeout(r, 100));
        let app = document.querySelector('st-app');
        app.n = 1; app.n = 2;
        await new Promise(r => setTimeout(r, 30));
        return events;
    });
    eq(result, ['rendered', 'updated:2'], 'одно updated на пачку изменений, DOM уже новый');
    await page.close();
});

await test('Toggle: aria-selected у role="tab", aria-expanded из разметки', async () => {
    let page = await open(`<div role="tablist"><button id="a" role="tab" trigger target="#pa">a</button><button id="b" role="tab" trigger target="#pb">b</button></div>
        <div id="pa"></div><div id="pb"></div><button id="acc" aria-expanded="false" class="acc" target="#body">acc</button><div id="body"></div>`, ['toggle']);
    let result = await page.evaluate(async () => {
        new Toggle({ trigger: '[role=tab]', group: 'radio' });
        new Toggle({ trigger: '.acc' });
        let aria = () => ['#a', '#b'].map(s => document.querySelector(s).getAttribute('aria-selected')).concat(document.querySelector('#acc').getAttribute('aria-expanded'));
        let start = aria();
        document.querySelector('#b').click();
        document.querySelector('#acc').click();
        let after = aria();
        await until(() => document.querySelector('#body').getAttribute('state') == 'active');
        document.querySelector('#acc').click();
        return [start, after, aria(), document.querySelector('#a').hasAttribute('tabindex')];
    });
    eq(result, [['false', 'false', 'false'], ['false', 'true', 'true'], ['false', 'true', 'false'], false], 'aria сразу при переключении, tabindex не трогается');
    await page.close();
});

await test('Toggle anchor: target — в hash id панели, ссылка на панель открывает вкладку', async () => {
    let page = await open(`<button id="ta" trigger target="#pa">a</button><button id="tb" trigger target="#pb">b</button><div id="pa"></div><div id="pb"></div>`, ['toggle'], '/#pb');
    let result = await page.evaluate(async () => {
        let toggle = new Toggle({ group: 'radio', anchor: 'target', keep_history: true });
        await until(() => document.querySelector('#tb').getAttribute('state') == 'active');
        let opened = document.querySelector('#tb').getAttribute('state');
        document.querySelector('#ta').click();
        return [opened, location.hash, toggle.params.anchor];
    });
    eq(result, ['active', '#pa', 'target'], 'загрузка с #pb, клик пишет #pa; keep_history не затирает target');
    await page.close();
});

await test('Toggle.refresh: вкладки из #for внутри <st-app>', async () => {
    let page = await open(`<st-app app="tabs"><div><button #for="t in tabs" #key="t" role="tab" class="tab" target="#p-{{ t }}">{{ t }}</button></div>
        <section #for="t in tabs" #key="t" id="p-{{ t }}" class="panel">{{ t }}</section></st-app>`, ['app', 'toggle'], '/#p-b');
    let result = await page.evaluate(async () => {
        let app = document.querySelector('st-app'), tabs = () => [...app.querySelectorAll('.tab')];
        // Toggle создан раньше, чем отрисовались вкладки: триггеры — функцией.
        let toggle = new Toggle({ trigger: () => app.querySelectorAll('.tab'), group: 'radio', anchor: 'target' });
        app.addEventListener('updated', () => toggle.refresh());
        app.addEventListener('rendered', () => toggle.refresh());
        App.create({ app: 'tabs', tabs: ['a', 'b'] });
        await until(() => document.querySelector('#p-b')?.getAttribute('state') == 'active');
        let fromHash = document.querySelector('#p-b').getAttribute('state');
        app.tabs.push('c');
        // Новую вкладку refresh() взял: aria-selected ставит привязка.
        await until(() => tabs()[2]?.hasAttribute('aria-selected'));
        tabs()[2].click();
        await until(() => location.hash == '#p-c'); await idle();
        let afterNew = tabs().map(t => t.getAttribute('aria-selected'));
        let hash = location.hash;
        app.tabs.splice(0, 1);
        await until(() => tabs().length == 2);
        tabs()[0].click();
        await until(() => location.hash == '#p-b'); await idle();
        return [fromHash, afterNew, hash, tabs().map(t => t.getAttribute('aria-selected')), location.hash];
    });
    eq(result, [
        'active',
        ['false', 'false', 'true'],
        '#p-c',
        ['true', 'false'],
        '#p-b',
    ], 'вкладка из hash после отрисовки, новая вкладка работает, удалённая отпущена');
    eq(page.errors, [], 'без ошибок');
    await page.close();
});

await test('Modal.refresh: триггер, появившийся после создания окна', async () => {
    let page = await open(`<div id="host"></div>`, ['modal']);
    let state = await page.evaluate(async () => {
        let m = new Modal({ content: '<div></div>', trigger: '.open' });
        document.querySelector('#host').innerHTML = '<button class="open">o</button>';
        m.refresh().refresh();
        document.querySelector('.open').click();
        await until(() => m.state === 'shown');
        return m.state;
    });
    eq(state, 'shown', 'новый триггер открывает окно, повторный refresh не дублирует');
    await page.close();
});

await test('Mask.refresh и Validator.refresh: новые поля привязаны, ушедшие отпущены', async () => {
    let page = await open(`<form id="f"><input class="m" required></form>`, ['mask', 'validator']);
    let result = await page.evaluate(() => {
        let form = document.querySelector('#f');
        let mask = new Mask({ target: '.m', mask: '00-00' });
        let validator = new Validator({ target: '.m' });
        let first = form.querySelector('.m');
        form.insertAdjacentHTML('beforeend', '<input class="m" required>');
        first.remove();
        mask.refresh(); validator.refresh();
        let fresh = form.querySelector('.m');
        fresh.value = '1234';
        fresh.dispatchEvent(new Event('input', { bubbles: true }));
        return [mask.value, validator.valid.length, typeof fresh.raw, typeof fresh.check, typeof first.raw, typeof first.check];
    });
    eq(result, [['12-34'], 1, 'function', 'function', 'undefined', 'undefined'], 'маска и проверка на новом поле, старое отпущено');
    eq(page.errors, [], 'без ошибок');
    await page.close();
});

await test('Select.refresh без аргумента: новые select подняты, ушедшие отпущены', async () => {
    let page = await open(`<div id="host"><select class="s"><option>a</option></select></div>`, ['select']);
    let result = await page.evaluate(() => {
        let select = new Select({ target: '.s' });
        let host = document.querySelector('#host');
        host.replaceChildren();
        host.insertAdjacentHTML('beforeend', '<select class="s"><option>b</option></select>');
        select.refresh();
        return [document.querySelectorAll('select-container').length, select.value, document.querySelector('select-trigger').textContent];
    });
    eq(result, [1, ['b'], 'b'], 'новый select обёрнут');
    eq(page.errors, [], 'без ошибок');
    await page.close();
});

await test('App: атрибут ready после отрисовки, debug подсказывает про undefined', async () => {
    let page = await open(`<st-app app="rd" debug><b>{{ obj.lable }}</b><i #for="x in rows">{{ x }}</i></st-app>`);
    let warns = [];
    page.on('console', m => m.type() === 'warning' && warns.push(m.text()));
    let result = await page.evaluate(async () => {
        App.create({ app: 'rd', obj: { label: 'a' }, rows: undefined });
        let el = document.querySelector('st-app');
        let early = el.hasAttribute('ready');
        await until(() => el.hasAttribute('ready'));
        return { early, ready: el.hasAttribute('ready') };
    });
    eq(result.ready, true, 'ready ставится после первой отрисовки');
    eq(warns.some(w => w.includes('obj.lable') && w.includes('undefined')), true, 'debug: опечатка в поле');
    eq(warns.some(w => w.includes('#for="rows"') || w.includes('#for="x in rows"') || w.includes('rows')), true, 'debug: #for по undefined');
    await page.close();
});

await test('App: готовые стили cloak и busy, отключение через meta', async () => {
    let page = await open(`<st-app app="cl" cloak><b>x</b></st-app>`);
    let r = await page.evaluate(() => {
        let el = document.querySelector('st-app');
        el.setAttribute('busy', '');
        return { style: document.querySelectorAll('style[data-st-app]').length,
                 busy: getComputedStyle(el).pointerEvents, hidden: getComputedStyle(el.querySelector('b')).visibility };
    });
    eq([r.style, r.busy, r.hidden], [1, 'none', 'hidden'], 'стили вставлены один раз и действуют до ready');
    await page.close();
    html = `<!doctype html><html><head><meta charset="utf-8"><meta name="st-app-styles" content="off">${UNTIL}<script src="/dist/app.min.js"></script></head><body></body></html>`;
    page = await context.newPage();
    await page.goto(ORIGIN + '/');
    eq(await page.evaluate(() => document.querySelectorAll('style[data-st-app]').length), 0, 'meta off - стили не вставляются');
    await page.close();
});

await test('Shape.refresh отпускает элементы, ушедшие из DOM', async () => {
    let page = await open(`<div id="host"><div class="c" style="width:100px;height:100px" shape="100 100 | M0 0H100V100H0Z"></div></div>`, ['shape']);
    let result = await page.evaluate(() => {
        let shape = new Shape({ target: '.c', scale: 0 });
        document.querySelector('#host').innerHTML = '<div class="c" style="width:100px;height:100px" shape="100 100 | M0 0H100V100H0Z"></div>';
        shape.refresh();
        return [shape.elements.length, shape.elements[0] === document.querySelector('.c'), !!document.querySelector('.c .shape-layer')];
    });
    eq(result, [1, true, true], 'в работе только новый элемент');
    await page.close();
});

await test('Uploader.refresh: новый корень поднят, ушедший отпущен', async () => {
    let root = `<div class="u"><div files-list></div><template entry><div file-item><span filename></span></div></template><button type="button" add-button>+</button></div>`;
    let page = await open(`<div id="host">${root}</div>`, ['uploader']);
    let result = await page.evaluate(root => {
        let uploader = new Uploader({ target: '.u', input_name: 'docs' });
        let old = document.querySelector('.u');
        document.querySelector('#host').innerHTML = root;
        uploader.refresh();
        let fresh = document.querySelector('.u');
        return [Uploader.find(old) === undefined, Uploader.find(fresh) === uploader, fresh.querySelectorAll('input[type=file]').length];
    }, root);
    eq(result, [true, true, 1], 'корни сменились, у нового своё поле выбора');
    eq(page.errors, [], 'без ошибок');
    await page.close();
});

await test('Typograf: body с height: 100% обрабатывает новый текст после прокрутки', async () => {
    let page = await open(`<style>html, body { height: 100%; margin: 0 }</style><div style="height: 6000px"></div>`, ['typograf']);
    let result = await page.evaluate(async () => {
        let typograf = new Typograf({ target: 'body' });
        scrollTo(0, 5000);
        await new Promise(r => setTimeout(r, 150));
        let p = document.createElement('p');
        p.textContent = 'Она пришла в дом на закате';
        document.body.append(p);
        await until(() => p.textContent.includes(' '), 500);
        let glued = p.textContent.includes(' ');
        typograf.destroy();
        return [document.body.getBoundingClientRect().bottom < 0, glued];
    });
    eq(result, [true, true], 'рамка body ушла с экрана, текст обработан');
    await page.close();
});

await test('Typograf: вставка блока обходит только его, а не весь body', async () => {
    let page = await open(`<main>${'<section><p>Она пришла в дом на закате</p></section>'.repeat(50)}</main>`, ['typograf']);
    let result = await page.evaluate(async () => {
        let asked = new Set(), native = getComputedStyle, applied = 0;
        new Typograf({ target: 'body', on_apply: () => applied++ });
        window.getComputedStyle = (el, ...rest) => (asked.add(el), native(el, ...rest));
        let tick = () => new Promise(r => setTimeout(r, 0));
        let old = () => [...asked].filter(el => el.closest('section')).length;

        // ScrollTrigger так меряет 100vh: положил пустой div и сразу убрал
        let probe = document.createElement('div');
        document.body.append(probe); probe.remove();
        await tick();
        let empty = [asked.size < 5, applied];

        asked.clear();
        let modal = document.createElement('div');
        modal.innerHTML = '<p>Окно в углу</p>';
        document.body.append(modal);
        await tick();
        let added = [old(), modal.textContent, applied];

        // замена страницы: новое содержимое и правка внутри него — за один проход
        asked.clear();
        let reads = 0; window.getComputedStyle = (el, ...rest) => (el.matches('.new p') && reads++, native(el, ...rest));
        let main = document.querySelector('main');
        main.innerHTML = '<section class="new"><p>Текст в блоке</p></section>';
        main.querySelector('section').append(Object.assign(document.createElement('p'), { textContent: 'Ещё в блоке' }));
        await tick();
        return { empty, added, page: main.textContent, once: reads <= 5 };
    });
    let nb = s => s.replace(/~/g, '\u00a0');
    eq(result, { empty: [true, 1], added: [0, nb('Окно в~углу'), 2], page: nb('Текст в~блокеЕщё в~блоке'), once: true }, 'обойдено только новое');
    await page.close();
});

await test('Typograf: блок между строками меняет их, рядом с блоками - нет', async () => {
    let page = await open(`<div id="a">Он жил в доме <b>долго</b></div><div id="b"><p>Один в поле</p></div><div id="c">Первая в ряду<br></div>`, ['typograf']);
    let result = await page.evaluate(async () => {
        new Typograf({ target: 'body' });
        let [a, b, c] = ['a', 'b', 'c'].map(id => document.getElementById(id)), tick = () => new Promise(r => setTimeout(r, 0));
        // блок разорвал строку: теперь "долго" одно на строке, а "доме" — последнее слово своей
        let block = Object.assign(document.createElement('div'), { textContent: 'Вставка в строку' });
        a.insertBefore(block, a.querySelector('b'));
        b.append(Object.assign(document.createElement('p'), { textContent: 'Два в поле' }));
        c.append(Object.assign(document.createElement('p'), { textContent: 'Вторая в ряду' }));
        await tick();
        let split = a.textContent;
        block.remove();
        await tick();
        let joined = a.textContent;
        a.append(' и в саду');
        await tick();
        return [split, joined, a.textContent, b.textContent, c.textContent].map(s => s.replace(/\u00a0/g, '~'));
    });
    eq(result, ['Он жил в~доме Вставка в~строкудолго', 'Он жил в~доме~долго', 'Он жил в~доме долго и~в~саду', 'Один в~полеДва в~поле', 'Первая в~рядуВторая в~ряду'], 'склейки строк и блоков');
    await page.close();
});

const tilde = `<script>window.seen = el => (typeof el == 'string' ? document.querySelector(el) : el).textContent.replace(/\\u00a0/g, '~');</script>`;

await test('Typograf: pre-line склеивается построчно, переводы строк целы', async () => {
    let page = await open(`${tilde}<p id="a" style="white-space: pre-line">Составы без компромиссов \n— мы в доме</p><p id="b" style="white-space: pre-wrap">жил в доме</p>
        <p id="c">жил <span style="white-space: pre">в доме</span></p>`, ['typograf']);
    let result = await page.evaluate(() => {
        new Typograf({ target: 'body' });
        return [seen('#a'), seen('#b'), seen('#c')];
    });
    eq(result, ['Составы без~компромиссов \n— мы в~доме', 'жил в доме', 'жил в доме'], 'строки по отдельности, pre и pre-wrap не тронуты');
    await page.close();
});

await test('Typograf: скрытые <br> и элементы строку не прерывают', async () => {
    let page = await open(`${tilde}<style>.off { display: none }</style><p id="a">каждый партнер<br class="off"> — наша любовь</p><p id="b">каждый партнер<br> — наша любовь</p>
        <p id="c">жил в<span class="off"> доме в саду</span> городе у реки</p>`, ['typograf']);
    let result = await page.evaluate(() => {
        new Typograf({ target: 'body', rules: { last_word: false } });
        return [seen('#a'), seen('#b'), seen('#c')];
    });
    eq(result, ['каждый партнер~— наша любовь', 'каждый партнер — наша любовь', 'жил в доме в~саду~городе у~реки'], 'текст вокруг скрытого — одна строка');
    await page.close();
});

await test('Typograf: смена ширины пересчитывает строки', async () => {
    let page = await open(`${tilde}<style>@media (min-width: 800px) { p { white-space: pre-line } br { display: none } }</style><p id="a">без слов \n— мы тут</p><p id="b">партнер<br> — любовь</p>`, ['typograf']);
    let calls = () => page.evaluate(() => [seen('#a'), seen('#b'), applied]);
    await page.setViewportSize({ width: 1000, height: 600 });
    await page.evaluate(() => { window.applied = 0; window.typograf = new Typograf({ target: 'body', rules: { last_word: false }, on_apply: () => applied++ }); });
    let wide = ['без~слов \n— мы тут', 'партнер~— любовь'], narrow = ['без~слов~— мы тут', 'партнер — любовь'];
    // склейка через перевод строки съедает его, но исходный текст помнится
    eq(await calls(), [...wide, 1], 'широкий экран');
    await page.setViewportSize({ width: 500, height: 600 });
    await page.evaluate(() => until(() => applied === 2));
    eq(await calls(), [...narrow, 2], 'узкий экран');
    await page.setViewportSize({ width: 1000, height: 600 });
    await page.evaluate(() => until(() => applied === 3));
    eq(await calls(), [...wide, 3], 'обратно');
    await page.setViewportSize({ width: 1010, height: 600 });
    await page.evaluate(() => new Promise(r => setTimeout(r, 250)));
    eq(await calls(), [...wide, 3], 'тот же режим: текст и on_apply не тронуты');
    await page.evaluate(() => typograf.destroy());
    await page.setViewportSize({ width: 500, height: 600 });
    await page.evaluate(() => new Promise(r => setTimeout(r, 250)));
    eq(await calls(), ['без слов \n— мы тут', 'партнер — любовь', 3], 'после destroy пересчёта нет');
    await page.close();
});

await test('Typograf: overrides и before_apply', async () => {
    let page = await open(`${tilde}<p id="a">жил в доме у реки</p><div class="off"><p id="b">жил в доме</p><p id="c" class="on">жил в доме</p><p id="d" class="some">в доме 5 лет</p></div>
        <p id="e">в доме <b class="off">в саду</b> у реки</p><p id="f" data-raw>в доме</p><p id="g" class="title">только мы</p>`, ['typograf']);
    let result = await page.evaluate(() => {
        let typograf = new Typograf({
            target: 'body',
            rules: { last_word: false },
            overrides: { '.off': false, '.on': true, '.some': { numbers: true }, '.title': { words: ['только'] }, '((': false },
            before_apply(el, rules) {
                if (el.matches('[data-raw]')) return false;
                if (el.id == 'a') rules.words = false;
            },
        });
        let out = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(id => seen('#' + id));
        let copy = typograf.clone({ target: null, overrides: { '.title': false } });
        return [...out, Object.keys(copy.params.overrides).length, copy.params.overrides['.title'], typograf.text('в доме', document.querySelector('#b')), seen(Object.assign(document.createElement('i'), { textContent: typograf.text('в доме') }))];
    });
    eq(result, ['жил в доме у реки', 'жил в доме', 'жил в~доме', 'в доме 5~лет', 'в~доме в саду у~реки', 'в доме', 'только~мы', 5, false, 'в доме', 'в~доме'], 'правила по элементам');
    eq(page.errors, [], 'без ошибок');
    await page.close();
});

await test('Typograf: apply() для элемента внутри цели, text() по элементу, список изменённых', async () => {
    let page = await open(`${tilde}<main><h2 style="white-space: pre-line">жил</h2><p>жил</p></main><pre>a</pre>`, ['typograf']);
    let result = await page.evaluate(() => {
        let log = [], typograf = new Typograf({ target: 'body', rules: { last_word: false }, on_apply: (el, changed) => log.push([el.localName, changed.map(e => e.localName)]) });
        let h2 = document.querySelector('h2');
        h2.textContent = 'без слов \n— в доме';
        typograf.apply(h2);   // синхронно, до MutationObserver
        let now = seen(h2), outside = new Typograf({ target: null }).apply(h2).elements.length;
        return [now, log, outside, typograf.text('без слов \n— мы', h2).replace(/\u00a0/g, '~'), typograf.text('в доме', document.querySelector('pre'))];
    });
    eq(result, ['без~слов \n— в~доме', [['body', []], ['body', ['h2']]], 0, 'без~слов \n— мы', 'в доме'], 'обработано сразу, по правилам элемента');
    await page.close();
});

// Видимый край текста: первый и последний столбец с краской в строке y..y+height снимка страницы.
// Мерит то, что нарисовал браузер, а не то, что посчитал Typograf
const edges = async (page, ...selectors) => {
    let shot = (await page.screenshot()).toString('base64');
    return page.evaluate(async ([shot, selectors]) => {
        let img = new Image();
        img.src = `data:image/png;base64,${shot}`;
        await img.decode();
        let canvas = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
        let ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        return selectors.map(selector => {
            let { top, height } = document.querySelector(selector).getBoundingClientRect();
            let { data } = ctx.getImageData(0, Math.ceil(top), img.width, Math.floor(height));
            let from = Infinity, to = -1;
            for (let i = 0; i < data.length; i += 4)
                if (data[i] < 128) { let x = i / 4 % img.width; from = Math.min(from, x); to = Math.max(to, x + 1); }
            return [from, to];
        });
    }, [shot, selectors]);
};
const near = (actual, expected, label) => eq(Math.abs(actual - expected) <= 1 ? expected : actual, expected, label);
const optical = `<style>body { margin: 0; font-family: sans-serif; background: #fff; color: #000 } main { width: 600px; margin-left: 50px } p { margin: 10px 0; line-height: 1.3 } .big { font-size: 120px } .small { font-size: 20px } .right { text-align: right }</style>`;

await test('Typograf optical: видимые края букв на одной линии', async () => {
    let page = await open(`${optical}<main><p id="a" class="small">Наши результаты</p><p id="b" class="big">Наши</p>
        <p id="c" class="big" style="text-transform: uppercase"><span>о</span>да</p><p id="d" class="big right" style="letter-spacing: -.04em">ИН</p></main>`, ['typograf']);
    let raw = await edges(page, '#a', '#b');
    eq(raw[1][0] - raw[0][0] > 5, true, 'optical: без правила крупная буква стоит правее');
    let boxes = await page.evaluate(() => {
        let size = () => [...document.querySelectorAll('p')].map(p => { let s = getComputedStyle(p); return Math.round(p.offsetWidth + parseFloat(s.marginLeft) + parseFloat(s.marginRight)); });
        let before = size();
        window.typograf = new Typograf({ target: 'body', overrides: { p: { optical: true } } });
        return [before, size()];
    });
    eq(boxes[1], boxes[0], 'optical: место блока не изменилось');
    let [a, b, c, d] = await edges(page, '#a', '#b', '#c', '#d');
    near(a[0], 50, 'optical: мелкая строка');
    near(b[0], 50, 'optical: крупная строка');
    near(c[0], 50, 'optical: text-transform и вложенный span');
    near(d[1], 650, 'optical: правый край, letter-spacing');
    let styles = await page.evaluate(() => { typograf.destroy(); return [...document.querySelectorAll('p')].map(p => p.getAttribute('style')?.split(':')[0] ?? null); });
    eq(styles, [null, null, 'text-transform', 'letter-spacing'], 'optical: destroy() снимает сдвиг');
    eq(page.errors, [], 'optical: без ошибок');
    await page.close();
});

await test('Typograf optical: выключен по умолчанию, где включать - overrides и before_apply', async () => {
    let page = await open(`${optical}<main class="big"><p>Н</p><p class="t">Н</p><p class="t off">Н</p><p data-optical>Н</p></main>`, ['typograf']);
    let out = await page.evaluate(() => {
        let state = () => [...document.querySelectorAll('p')].map(p => !!p.style.marginLeft);
        let plain = new Typograf({ target: 'body' }), out = [state()];
        plain.destroy();
        new Typograf({ target: 'body', overrides: { '.t': { optical: true }, '.off': false }, before_apply(el, rules) { if (el.dataset.optical != null) rules.optical = true; } });
        return [...out, state()];
    });
    eq(out, [[false, false, false, false], [false, true, false, true]], 'optical: где включён');
    await page.close();
});

await test('Typograf optical: внутренний отступ, свои margin, чего не двигает', async () => {
    let page = await open(`${optical}<style>.icon::before { content: "•" } i { display: inline-block; width: 9px; height: 9px }</style><main class="big">
        <p id="pad" style="padding: 0 40px">Н</p><p id="margin" style="margin-left: 30px">Н</p>
        <p class="no" style="text-align: center">Н</p><p class="no icon">Н</p><p class="no"><i></i>Н</p><p class="no"><span style="padding-left: 4px">Н</span></p>
        <div class="no">Н<p class="no" style="direction: rtl">Н</p></div><p class="no" style="display: flex">Н</p><p class="no"><b typograf-skip>Н</b></p></main>`, ['typograf']);
    let out = await page.evaluate(() => {
        new Typograf({ target: 'body', rules: { optical: true } });
        let left = (id, prop) => parseFloat(getComputedStyle(document.getElementById(id))[prop]);
        return [left('pad', 'marginLeft'), left('pad', 'paddingLeft') < 40, left('pad', 'paddingRight') > 40, left('margin', 'marginLeft') < 30 && left('margin', 'marginLeft') > 0,
            [...document.querySelectorAll('.no')].filter(el => /margin|padding|indent/.test(el.style.cssText)).length];
    });
    eq(out, [0, true, true, true, 0], 'optical: способ сдвига и исключения');
    await page.close();
});

await test('Typograf optical: правки текста, разбивка на строки, смена ширины', async () => {
    let page = await open(`${optical}<style>@media (max-width: 700px) { #t { margin-left: 20px } }</style><main><h2 id="t" class="big" style="margin-top: 0; margin-bottom: 0">Наши</h2></main>`, ['typograf']);
    await page.evaluate(() => { window.t = document.querySelector('#t'); window.typograf = new Typograf({ target: 'body', rules: { optical: true } }); });
    let left = () => page.evaluate(() => parseFloat(getComputedStyle(t).marginLeft));
    let stem = await left();
    eq(stem < -5, true, 'optical: исходный сдвиг');

    await page.evaluate(() => { t.firstChild.data = 'Туда'; }); await tick(page);
    eq(await left() > stem, true, 'optical: другая буква - другой сдвиг');

    // так делает SplitText: текст заменён блоками-строками, у каждой свой сдвиг, у заголовка - нет
    await page.evaluate(() => { t.innerHTML = '<div style="overflow: clip"><div id="l1">Наши</div></div><div style="overflow: clip"><div id="l2">Ода</div></div>'; }); await tick(page);
    eq(await left(), 0, 'optical: разбитый заголовок сам не сдвинут');
    let [l1, l2] = await edges(page, '#l1', '#l2');
    near(l1[0], 50, 'optical: первая строка');
    near(l2[0], 50, 'optical: вторая строка');

    await page.evaluate(() => { t.textContent = 'Наши'; }); await tick(page);
    eq(await left(), stem, 'optical: разбивка снята');
    await page.setViewportSize({ width: 690, height: 600 });
    await page.evaluate(([stem]) => until(() => Math.abs(parseFloat(getComputedStyle(t).marginLeft) - 20 - stem) < .5), [stem]);
    near(await left(), 20 + stem, 'optical: margin из media-запроса');
    eq(page.errors, [], 'optical: правки без ошибок');
    await page.close();
});

await test('Typograf optical: transition: all не искажает замер', async () => {
    let page = await open(`${optical}<main><p id="t" class="big" style="transition: all 5s">Н</p></main>`, ['typograf']);
    let out = await page.evaluate(() => {
        let typograf = new Typograf({ target: 'body', rules: { optical: true } }), t = document.querySelector('#t');
        let read = () => [t.style.marginLeft, Math.round(parseFloat(getComputedStyle(t).marginLeft))];
        let first = read();
        for (let i = 0; i < 3; i++) typograf.refresh();
        return [JSON.stringify(first) == JSON.stringify(read()), first[1] < -5, t.style.transition.includes('5s')];
    });
    eq(out, [true, true, true], 'optical: сдвиг сразу и не накапливается');
    await page.close();
});

await test('Typograf hanging: кавычка висит, буква на линии', async () => {
    let page = await open(`${optical}<main><p id="a" class="big">Наши</p><p id="b" class="big">«Наши»</p><p id="c" class="big">— Наши</p><p id="d" class="big">«Наши <i style="display: inline-block">x</i></p></main>`, ['typograf']);
    let out = await page.evaluate(() => {
        let glyph = (id, n) => { let r = document.createRange(), node = document.getElementById(id).firstChild; r.setStart(node, n); r.setEnd(node, n + 1); return Math.round(r.getBoundingClientRect().left); };
        let typograf = new Typograf({ target: 'body', rules: { optical: true, hanging: true } });
        let first = [glyph('a', 0) - glyph('b', 1), document.querySelector('#c').style.textIndent, document.querySelector('#d').style.textIndent];
        typograf.destroy();
        new Typograf({ target: 'body', rules: { optical: true, hanging: '—' } });
        return [...first, Math.abs(glyph('a', 0) - glyph('c', 2)) <= 1, document.querySelector('#b').style.textIndent];
    });
    eq(out, [0, '', '', true, ''], 'hanging: кавычка и свой набор');
    await page.close();
});

await test('Typograf и Observer: target функцией пересканируется в refresh()', async () => {
    let page = await open(`<div id="host"><p class="t">a</p></div>`, ['typograf', 'observer']);
    let result = await page.evaluate(() => {
        let host = document.querySelector('#host');
        let typograf = new Typograf({ target: () => host.querySelectorAll('.t'), lazy: false });
        let observer = new Observer({ target: () => host.querySelectorAll('.t') });
        let before = [typograf.elements.length, observer.elements.length];
        host.innerHTML = '<p class="t">b</p><p class="t">c</p>';
        typograf.refresh();
        observer.refresh();
        return [before, typograf.elements.length, observer.elements.length, typograf.elements.every(el => el.isConnected)];
    });
    eq(result, [[1, 1], 2, 2, true], 'новые элементы взяты, ушедшие отпущены');
    eq(page.errors, [], 'без ошибок');
    await page.close();
});

await test('Loader.refresh: контейнер заново по target', async () => {
    let page = await open(`<div id="host"><div class="box"></div></div>`, ['loader']);
    let result = await page.evaluate(() => {
        let host = document.querySelector('#host');
        let loader = new Loader({ target: () => host.querySelector('.box') });
        let old = loader.target;
        host.innerHTML = '<div class="box"></div>';
        loader.refresh();
        return [old !== loader.target, loader.target === host.querySelector('.box'), Loader.find(loader.target) === loader, Loader.find(old) === undefined];
    });
    eq(result, [true, true, true, true], 'загрузка пойдёт в новый контейнер');
    eq(page.errors, [], 'без ошибок');
    await page.close();
});

// ---------------------------------------------------------------------------
// 1.10.0: группы Toggle, клавиатура, лимиты Uploader, фокус и переходы Modal
// ---------------------------------------------------------------------------

const groupMarkup = `<div id="tabs" role="tablist">${[1, 2, 3].map(i =>
    `<button role="tab" id="t${i}" trigger target="#p${i}" ${i == 1 ? 'state="active"' : ''}>${i}</button>`).join('')}</div>
    ${[1, 2, 3].map(i => `<div id="p${i}" ${i == 1 ? 'state="active"' : ''}>${i}</div>`).join('')}`;
const groupStates = () => [1, 2, 3].map(i => ['t', 'p'].map(p => document.getElementById(p + i).getAttribute('state')).join('/'));
const ONE = i => [1, 2, 3].map(n => n == i ? 'active/active' : 'inactive/inactive');

for (let group of ['radio', true]) await test(`Toggle group ${group}: клики во время анимации оставляют один активный`, async () => {
    let page = await open(groupMarkup, ['toggle']);
    let result = await page.evaluate(async ([group, states]) => {
        states = eval(states);
        let wait = ms => new Promise(r => setTimeout(r, ms));
        window.log = [];
        new Toggle({ group, duration: 0.15, on_activate: t => log.push('+' + t.id), on_deactivate: t => log.push('-' + t.id) });
        let out = {};
        t2.click(); await wait(70); t3.click(); await wait(450);
        out.gap = states();
        out.log = log.splice(0).sort();
        t1.click(); t2.click(); await wait(450);
        out.same_tick = states();
        log.splice(0);
        // Вернуться на вкладку, которая ещё закрывается.
        t3.click(); await wait(70); t2.click(); await wait(450);
        out.back = states();
        for (let i = 0; i < 12; i++) { [t1, t2, t3][i % 3].click(); await wait(i * 3); }
        await wait(450);
        out.storm = states();
        out.aria = [t1, t2, t3].map(t => t.getAttribute('aria-selected'));
        return out;
    }, [group, `(${groupStates})`]);
    eq(result, { gap: ONE(3), log: ['+t3', '-t1', '-t2'], same_tick: ONE(2), back: ONE(2), storm: ONE(3), aria: ['false', 'false', 'true'] },
        'один активный, прерванный переход не дописывает state и не зовёт on_activate');
    await page.close();
});

await test('Toggle без прерывания: повторный клик по тому же элементу игнорируется', async () => {
    let page = await open(groupMarkup, ['toggle']);
    let result = await page.evaluate(async () => {
        let wait = ms => new Promise(r => setTimeout(r, ms));
        new Toggle({ group: true, duration: 0.15 });
        t2.click(); t2.click(); await wait(70); t2.click(); await wait(400);
        let opened = t2.getAttribute('state');
        t2.click(); await wait(70); t2.click(); await wait(400);
        return [opened, t2.getAttribute('state')];
    });
    eq(result, ['active', 'inactive'], 'двойной клик открывает и закрывает один раз');
    await page.close();
});

await test('Toggle: destroy() в середине перехода не меняет state', async () => {
    let page = await open(groupMarkup, ['toggle']);
    let result = await page.evaluate(async () => {
        let toggle = new Toggle({ group: 'radio', duration: 0.05 });
        t2.click(); toggle.destroy();
        await new Promise(r => setTimeout(r, 250));
        return [t1, t2].map(t => t.getAttribute('state'));
    });
    eq(result, ['active', 'inactive'], 'кадры из очереди отменены');
    await page.close();
});

await test('Toggle: триггер, который сам себе цель, переключается дальше', async () => {
    let page = await open(`<button id="b" trigger target="#b">x</button>`, ['toggle']);
    let result = await page.evaluate(async () => {
        let out = [];
        new Toggle({});
        for (let i = 0; i < 3; i++) { b.click(); await idle(); out.push(b.getAttribute('state')); }
        return out;
    });
    eq(result, ['active', 'inactive', 'active'], 'переход цели не держит триггер');
    await page.close();
});

await test('Toggle keyboard: стрелки, Home, End и один Tab-стоп', async () => {
    let page = await open(groupMarkup, ['toggle']);
    await page.evaluate(() => { t2.disabled = true; new Toggle({ group: 'radio', keyboard: true }); });
    let now = () => page.evaluate(() => [document.activeElement.id, [t1, t2, t3].map(t => t.tabIndex), [t1, t2, t3].findIndex(t => t.getAttribute('aria-selected') == 'true') + 1]);
    eq(await page.evaluate(() => [t1, t2, t3].map(t => t.tabIndex)), [0, -1, -1], 'в обходе только активный');
    await page.focus('#t1');
    await page.keyboard.press('ArrowRight');
    eq(await now(), ['t3', [-1, -1, 0], 3], 'недоступная вкладка пропущена');
    await page.keyboard.press('ArrowRight');
    eq(await now(), ['t1', [0, -1, -1], 1], 'по кругу');
    await page.keyboard.press('End');
    eq(await now(), ['t3', [-1, -1, 0], 3], 'End');
    await page.keyboard.press('Home');
    eq(await now(), ['t1', [0, -1, -1], 1], 'Home');
    await page.close();
});

await test('Uploader: лимиты считают файлы одной пачки, alert один', async () => {
    let page = await open(uploaderMarkup, ['uploader']);
    let dialogs = [];
    page.on('dialog', d => { dialogs.push(d.message()); d.dismiss(); });
    await page.evaluate(() => {
        window.codes = [];
        document.addEventListener('uploader:error', e => codes.push(e.detail.error.code));
        new Uploader({ target: '#up', input_name: 'FILES', limits: { files: 3, total_size: 25 }, entry: '<div file-item><span filename></span></div>' });
    });
    let choose = async sizes => {
        let [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('[add-button]')]);
        await chooser.setFiles(sizes.map((size, i) => ({ name: i + '.txt', mimeType: 'text/plain', buffer: Buffer.alloc(size) })));
        await page.waitForTimeout(200);
        return page.evaluate(() => [document.querySelectorAll('[file-item]').length, codes.splice(0)]);
    };
    eq(await choose([1, 1, 1, 1, 1]), [3, [0, 0]], 'files: 3 из пяти');
    eq(dialogs, ['Максимум файлов: 3'], 'одно сообщение на пачку');
    await page.evaluate(() => document.querySelector('#up').clear());
    eq(await choose([10, 10, 10]), [2, [2]], 'total_size');
    await page.close();
});

await test('Uploader: accept из limits.mimes', async () => {
    let page = await open(['a', 'b', 'c', 'd', 'e'].map(id => `<div id="${id}"><div files-list></div></div>`).join(''), ['uploader']);
    let result = await page.evaluate(() => {
        let make = (id, mimes, accept) => {
            new Uploader({ target: '#' + id, input_name: 'F', limits: { mimes }, entry: '<div file-item></div>', ...(accept === undefined ? {} : { accept }) });
            return document.querySelector(`#${id} input[type=file]`).accept;
        };
        return [
            make('a', ['image/*', 'application/pdf', 'image/svg+xml', 'application/vnd.ms-excel']),
            make('b', ['image/.+', 'application/pdf']),
            make('c', []),
            make('d', ['image/*'], '.png'),
            make('e', ['image/*'], false),
        ];
    });
    eq(result, ['image/*,application/pdf,image/svg+xml,application/vnd.ms-excel', '', '', '.png', ''], 'регулярка отключает accept, параметр главнее');
    await page.close();
});

await test('Uploader: image/svg+xml в mimes проходит', async () => {
    let page = await open(uploaderMarkup, ['uploader']);
    await page.evaluate(() => new Uploader({ target: '#up', input_name: 'F', limits: { mimes: ['image/svg+xml'] }, entry: '<div file-item></div>' }));
    let [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('[add-button]')]);
    await chooser.setFiles({ name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
    await tick(page);
    eq(await page.$$eval('[file-item]', n => n.length), 1, 'файл добавлен');
    await page.close();
});

await test('Mask: шаблон без слотов предупреждает', async () => {
    let page = await open(`<input id="a" mask="+421 ### ###"><input id="b" mask="+421 000 000">`, ['mask']);
    await page.evaluate(() => new Mask());
    eq([page.errors.length, page.errors[0]?.includes('+421 ### ###')], [1, true], 'одно предупреждение, с самим шаблоном');
    await page.close();
});

await test('Validator mask: неполная маска невалидна, пустое поле — нет', async () => {
    let page = await open(`<input id="d">`, ['mask', 'validator']);
    let result = await page.evaluate(() => {
        new Mask({ target: '#d', mask: '00-00', validation_message: 'Допишите' });
        new Validator({ target: '#d', mask: true });
        return ['', '12', '1234'].map(v => { d.set(v); d.check(); return [d.validationMessage, d.getAttribute('state')]; });
    });
    eq(result, [['', 'valid'], ['Допишите', 'invalid'], ['', 'valid']], 'текст берётся у маски');
    await page.close();
});

await test('Modal trap_focus: фокус входит, Tab ходит по кругу, закрытие возвращает', async () => {
    let page = await open(`<button id="out">o</button><div id="m" aria-modal="true" role="dialog"><button id="x">1</button><button disabled>-</button><input id="y"></div><button id="after">a</button>`, ['modal']);
    let id = () => page.evaluate(() => document.activeElement.id);
    await page.evaluate(async () => { window.m1 = new Modal({ content: '#m', duration: 0.05 }); out.focus(); m1.show(); await until(() => m1.state == 'shown'); });
    let seen = [await id()];
    for (let key of ['Tab', 'Tab', 'Tab', 'Shift+Tab']) { await page.keyboard.press(key); seen.push(await id()); }
    eq(seen, ['m', 'x', 'y', 'x', 'y'], 'окно, затем круг по доступным');
    await page.evaluate(async () => { m1.hide(); await until(() => m1.state == 'hidden'); });
    eq(await id(), 'out', 'фокус вернулся');
    await page.close();
});

await test('Modal trap_focus: без aria-modal фокус не трогается', async () => {
    let page = await open(`<button id="out">o</button><div id="m"><button id="x">1</button></div>`, ['modal']);
    let id = await page.evaluate(async () => { let m = new Modal({ content: '#m' }); out.focus(); m.show(); await until(() => m.state == 'shown'); return document.activeElement.id; });
    eq(id, 'out', 'прежнее поведение');
    await page.close();
});

await test('Modal: ссылка на раздел закрывает окно и прокручивает к разделу', async () => {
    let page = await open(`<div style="height:3000px">top</div><h2 id="sec">s</h2><div style="height:3000px"></div>
        <div id="m"><a id="go" href="#sec" action="close">go</a><button id="no" action="close">x</button></div>`, ['modal']);
    let run = id => page.evaluate(async id => {
        scrollTo(0, 100);
        let m = window.m1 ??= new Modal({ content: '#m', duration: 0.05 });
        m.show(); await until(() => m.state == 'shown');
        document.getElementById(id).click(); await until(() => m.state == 'hidden');
        await new Promise(r => setTimeout(r, 50));
        return [Math.round(scrollY), Math.abs(sec.getBoundingClientRect().top) < 2];
    }, id);
    eq((await run('go'))[1], true, 'страница у раздела');
    eq(await run('no'), [100, false], 'обычное закрытие возвращает прокрутку');
    await page.close();
});

await test('Modal: transition слоёв задаётся CSS-переменными', async () => {
    let page = await open(`<style>.mine { --modal-container-transition: translate .2s linear; } modal:has(.slow) { --modal-transition: opacity var(--modal-duration) linear; }</style>
        <div id="a">a</div><div id="b" class="slow">b</div>`, ['modal']);
    let result = await page.evaluate(() => {
        let a = new Modal({ content: '#a', duration: 0.3 }), b = new Modal({ content: '#b', duration: 0.3 });
        a.container.classList.add('mine');
        let css = el => { let s = getComputedStyle(el); return [s.transitionProperty, s.transitionDuration, s.transitionTimingFunction]; };
        return [css(a.modal), css(a.area), css(a.container), css(b.modal), css(b.content)];
    });
    eq(result, [['all', '0.3s', 'ease'], ['all', '0.3s', 'ease'], ['translate', '0.2s', 'linear'], ['opacity', '0.3s', 'linear'], ['opacity', '0.3s', 'linear']], 'без переменных — как раньше');
    await page.close();
});

await test('Select: закрытый список скрыт, стиль перекрывается проектом', async () => {
    let page = await open(`<select id="s"><option>a</option><option>b</option></select>`, ['select']);
    let result = await page.evaluate(async () => {
        let select = new Select({ target: '#s' }), list = document.querySelector('select-options');
        let see = () => getComputedStyle(list).visibility, out = [see()];
        select.open('#s'); await until(() => see() == 'visible'); out.push(see());
        await until(() => document.querySelector('select-container').getAttribute('state') == 'open');
        select.close('#s'); await until(() => see() == 'hidden'); out.push(see());
        document.head.insertAdjacentHTML('beforeend', '<style>select-options { visibility: visible }</style>');
        await until(() => see() == 'visible'); out.push(see());
        return out;
    });
    eq(result, ['hidden', 'visible', 'hidden', 'visible'], 'видимость по state');
    await page.close();
});

await test('Route: state в navigate() и источник перехода', async () => {
    let page = await open('', ['route']);
    let result = await page.evaluate(async () => {
        let log = [];
        document.addEventListener('route', e => log.push([e.detail.source, e.detail.path, history.state]));
        let route = new Route({ mode: 'history' });
        route.get('*', () => log.at(-1).push(route.source));
        await until(() => log.length == 1);
        route.navigate('/a', { state: { at: 1 } });
        route.navigate('/b');
        history.back(); await until(() => log.length == 4);
        return log;
    });
    eq(result, [['init', '/', null, 'init'], ['navigate', '/a', { at: 1 }, 'navigate'], ['navigate', '/b', null, 'navigate'], ['popstate', '/a', { at: 1 }, 'popstate']], 'state записан до обработчиков');
    await page.close();
});

await test('App teardown: событие при уходе, календарь отпускает document и оживает', async () => {
    let page = await open(`<form id="f"><st-app app="datepicker" id="c" :name="d" :input-id="i"></st-app></form>`, ['app', 'app/datepicker']);
    let result = await page.evaluate(async () => {
        App.create(globalThis.datepicker ?? Datepicker);
        let cal = document.querySelector('#c'), count = 0;
        await until(() => cal._abort);
        cal.addEventListener('teardown', () => count++);
        let signal = cal._abort.signal, out = [];
        document.body.append(cal); await new Promise(r => setTimeout(r, 30));
        out.push(count, signal.aborted);
        cal.remove(); await until(() => count);
        out.push(count, signal.aborted);
        f.append(cal); await until(() => cal._abort.signal !== signal);
        cal.value = '2026-12-14'; await until(() => cal.querySelector('#i').value);
        out.push(cal.querySelector('#i').value, cal._abort.signal.aborted);
        return out;
    });
    eq(result, [0, false, 1, true, '14.12.2026', false], 'перенос не считается уходом');
    eq(page.errors, [], 'без ошибок');
    await page.close();
});

// ---------------------------------------------------------------------------
// clone(): глубокое слияние параметров, ready(): экземпляр по элементу
// ---------------------------------------------------------------------------

await test('clone(): вложенные объекты сливаются вглубь, массивы и хуки заменяются', async () => {
    let page = await open(`<input id="m1" mask="{dd:00}.{mm:00}"><input id="m2" mask="{dd:00}.{mm:00}">
        <p id="t1">в доме</p><p id="t2">в доме</p><div id="s1"></div><div id="s2"></div>
        <button id="g1" trigger></button><button id="g2" trigger></button>`, ['mask', 'typograf', 'shape', 'toggle', 'validator']);
    let result = await page.evaluate(() => {
        let mask = new Mask({ target: '#m1', groups: { dd: { min: 1, max: 31 }, mm: { min: 1, max: 12 } } });
        let mask2 = mask.clone({ target: '#m2', groups: { dd: { max: 30 } } });
        let mask3 = mask.clone({ target: [], mask: '00' });

        let typo = new Typograf({ target: '#t1', overrides: { '.a': { words: false }, '.b': false } });
        let typo2 = typo.clone({ target: '#t2', overrides: { '.a': { dash: false } } });

        let shape = new Shape({ target: '#s1' });
        let shape2 = shape.clone({ target: '#s2', breakpoints: { tablet: 900 } });

        let calls = [];
        let toggle = new Toggle({ trigger: '#g1', duration: 0.1, on_init: () => calls.push('base') });
        let toggle2 = toggle.clone({ trigger: '#g2', duration: undefined, on_init: () => calls.push('copy') });

        let validator = new Validator({ target: [], events: ['input', 'blur'] });
        let validator2 = validator.clone({ events: ['change'] });

        return [
            mask2.params.groups, mask.params.groups.dd, mask3.params.mask,
            typo2.params.overrides,
            shape2.params.breakpoints,
            toggle2.params.duration, calls, toggle2.params.parent === toggle,
            validator2.params.events,
        ];
    });
    eq(result, [
        { dd: { min: 1, max: 30 }, mm: { min: 1, max: 12 } }, { min: 1, max: 31 }, '00',
        { '.a': { words: false, dash: false }, '.b': false },
        { tablet: 900 },
        0.1, ['base', 'copy'], true,
        ['change'],
    ], 'clone: groups и overrides по ключам, mask и breakpoints целиком, хук заменяется, undefined не перебивает');
    eq(page.errors, [], 'clone: без ошибок');
    await page.close();
});

await test('Loader.clone(): formats сливаются по типу и параметру', async () => {
    let page = await open(`<div id="list"></div><div id="list2"></div>`, ['loader']);
    let result = await page.evaluate(() => {
        let loader = new Loader({ target: '#list', formats: { json: { source: 'items', mode: 'replace' } } });
        let copy = loader.clone({ target: '#list2', formats: { json: { mode: 'prepend' }, html: { source: '.card' } } });
        return [copy.target.id, copy.params.parent === loader];
    });
    eq(result, ['list2', true], 'Loader.clone: новый контейнер, parent');
    await page.close();
});

await test('ready(): экземпляр по элементу и селектору — сразу или после создания', async () => {
    let page = await open(`<button id="a" trigger></button><button id="b" trigger></button><div id="promo">Окно</div>`, ['toggle', 'modal']);
    let result = await page.evaluate(async () => {
        let out = [];
        // Ждём до создания: селектором и элементом.
        let early = Toggle.ready('#a');
        let byElement = Toggle.ready(document.querySelector('#b'));
        let modal = Modal.ready('#promo');
        await new Promise(r => setTimeout(r, 20));

        let toggle = new Toggle({ trigger: '#a, #b' });
        out.push((await early) === toggle, (await byElement) === toggle);
        // Уже взятый — сразу; селектор, совпадающий с несколькими, — по первому совпадению.
        out.push((await Toggle.ready('[trigger]')) === toggle);

        let m = new Modal({ content: '#promo' });
        out.push((await modal) === m, Modal.find('#promo') === m);

        // Экземпляр другого класса не подходит: Toggle.ready не разрешается окном.
        let other = await Promise.race([Toggle.ready('#promo').then(() => 'resolved'), new Promise(r => setTimeout(() => r('pending'), 50))]);
        out.push(other);

        // Отмена ожидания и неверный селектор.
        let controller = new AbortController();
        let aborted = Toggle.ready('#later', { signal: controller.signal }).catch(e => e.name);
        controller.abort();
        out.push(await aborted);
        out.push(await Toggle.ready('[[bad').catch(e => e.name));
        out.push(await Toggle.ready(42).catch(e => e.name));
        return out;
    });
    eq(result, [true, true, true, true, true, 'pending', 'AbortError', 'SyntaxError', 'TypeError'], 'ready: сразу, позже, класс, отмена, ошибки');
    eq(page.errors, [], 'ready: без ошибок');
    await page.close();
});

await test('ready(): элемент, отрисованный позже и взятый в refresh()', async () => {
    let page = await open(`<nav id="tabs"></nav>`, ['toggle']);
    let result = await page.evaluate(async () => {
        let toggle = new Toggle({ trigger: () => document.querySelectorAll('#tabs [trigger]'), group: 'radio' });
        let waiting = Toggle.ready('#tabs [trigger]');
        document.querySelector('#tabs').innerHTML = '<button trigger>1</button>';
        toggle.refresh();
        return (await waiting) === toggle;
    });
    eq(result, true, 'ready: триггер из refresh() разрешает ожидание');
    await page.close();
});

await test('App.ready() и App.extend: обработчики events с одним именем не теряются', async () => {
    let page = await open(`<st-app app="child" id="c"></st-app>`);
    let result = await page.evaluate(async () => {
        let calls = [];
        let early = App.ready('#c');
        App.create({ app: 'base', n: 1, template: '<b>{{ n }}</b>', events: { rendered() { calls.push('base:' + this.n); } } });
        App.extend('base', { app: 'child', n: 2, events: { rendered() { calls.push('child:' + this.n); }, updated() {} } });
        let el = await early;
        let again = await App.ready(el);
        return [el.id, again === el, el.hasAttribute('ready'), el.textContent, calls];
    });
    eq(result, ['c', true, true, '2', ['base:2', 'child:2']], 'App.ready ждёт отрисовки, extend вызывает базовый и свой rendered');
    eq(page.errors, [], 'App.ready: без ошибок');
    await page.close();
});

// ---------------------------------------------------------------------------
// app/form: ошибки сервера по полям
// ---------------------------------------------------------------------------

const FORM_ERRORS = `<st-app app="form"><form action="/submit" method="post" novalidate>
    <input name="name" id="name"><p form-error="name" id="name-error" hidden></p>
    <input name="tags[]"><p form-error="tags[]" hidden></p>
    <input name="note">
    <p form-error hidden></p>
</form></st-app><script>App.create(Form)</script>`;

// Отвечает на отправку формы ответами по очереди, последний повторяется.
const answers = (...list) => page => page.route('**/submit', route => {
    let [status, body] = list.length > 1 ? list.shift() : list[0];
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
});

const formState = page => page.evaluate(() => {
    let slots = [...document.querySelectorAll('[form-error]')].map(el => el.hidden ? null : el.textContent);
    let invalid = [...document.querySelectorAll('[aria-invalid]')].map(el => el.name);
    return { slots, invalid, focus: document.activeElement?.name ?? null };
});

const submit = page => page.evaluate(() => new Promise(r => {
    let el = document.querySelector('st-app');
    el.addEventListener('form:complete', () => setTimeout(r, 0), { once: true });
    el.form.requestSubmit();
}));

await test('form: 422 раскладывает ошибки по полям', async () => {
    let page = await open(FORM_ERRORS, ['app', 'app/form'], '/', answers([422, { message: 'Проверьте', errors: { note: 'Длинно', 'tags.0': ['Пусто', 'Мало'], name: 'Заполните', lost: 'Нет поля' } }]));
    await page.evaluate(() => App.ready('st-app'));
    await submit(page);
    eq(await formState(page), { slots: ['Заполните', 'Пусто\nМало', 'Длинно\nНет поля'], invalid: ['name', 'tags[]', 'note'], focus: 'name' }, 'form: слоты, aria-invalid, фокус');
    eq(await page.evaluate(() => document.querySelector('#name').getAttribute('aria-describedby')), 'name-error', 'form: aria-describedby');

    await page.fill('#name', 'Ján');
    eq(await formState(page), { slots: [null, 'Пусто\nМало', null], invalid: ['tags[]', 'note'], focus: 'name' }, 'form: ввод снимает ошибку поля и общую');
    await page.evaluate(() => document.querySelector('st-app').reset());
    eq((await formState(page)).invalid, [], 'form: reset() снимает ошибки');
    await page.close();
});

await test('form: form:errors - правка, отмена; без errors всё как раньше', async () => {
    let page = await open(FORM_ERRORS, ['app', 'app/form'], '/', answers(
        [422, { errors: { name: 'А' } }], [422, { errors: { name: 'А' } }], [500, { message: 'Сбой' }], [422, { errors: ['список'] }]));
    await page.evaluate(async () => {
        let el = await App.ready('st-app');
        window.seen = [];
        el.addEventListener('form:failed', () => seen.push('failed'));
        el.addEventListener('form:errors', e => {
            seen.push('errors');
            if (seen.length === 2) e.detail.errors.name = 'Б'; else e.preventDefault();
        });
    });
    await submit(page);
    eq((await formState(page)).slots, ['Б', null, null], 'form:errors меняет тексты');
    await submit(page);
    eq((await formState(page)).slots, [null, null, null], 'form:errors отменён - своё отображение');
    await submit(page);
    await submit(page);
    eq(await page.evaluate(() => seen), ['failed', 'errors', 'failed', 'errors', 'failed', 'failed'], 'form: ответ без ошибок по полям - только form:failed');
    await page.close();
});

await test('form: проверка до отправки пишет в те же слоты', async () => {
    let page = await open(FORM_ERRORS, ['app', 'app/form']);
    await page.evaluate(async () => {
        let el = await App.ready('st-app');
        el.validate({ name: field => field.value ? '' : 'Заполните' });
        await new Promise(r => setTimeout(r, 0));   // validators применяет watch()
        el.form.requestSubmit();
    });
    eq(await formState(page), { slots: ['Заполните', null, null], invalid: ['name'], focus: 'name' }, 'form: валидатор и слот');
    await page.close();
});

await browser.close();

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
