// Автотесты Core.fetch: node tests/core.test.mjs
// Ненулевой exit-код при провале. Браузер не нужен — XMLHttpRequest подменён
// фейком, который отвечает заранее заданным статусом, заголовком и телом.

let failed = 0, passed = 0;

function eq(actual, expected, label) {
    let a = JSON.stringify(actual), e = JSON.stringify(expected);
    if (a === e) { passed++; return; }
    failed++;
    console.error(`FAIL: ${label}\n  ожидалось: ${e}\n  получено:  ${a}`);
}

// ---------------------------------------------------------------------------
// Окружение: фейковый XHR и заглушки DOM
// ---------------------------------------------------------------------------

let next = null; // { status, type, body } — ответ для следующего запроса
let sent = null;  // последний запрос: { method, url, headers, body }

class FakeXHR {
    responseType = '';
    readyState = 0;
    status = 0;
    statusText = '';
    #body = '';
    #type = null;

    get responseText() {
        if (this.responseType && this.responseType !== 'text')
            throw new Error('InvalidStateError: responseText недоступен при responseType');
        return this.#body;
    }
    get response() {
        if (this.responseType === 'json')
            try { return JSON.parse(this.#body) } catch (e) { return null }
        return this.#body;
    }
    getResponseHeader(name) { return name.toLowerCase() == 'content-type' ? this.#type : null }
    setRequestHeader(name, value) { sent.headers[name] = value }
    open(method, url) { sent = { method, url, headers: {}, body: null } }
    abort() {}
    send(payload) {
        sent.body = payload;
        const { status, type = null, body = '', network = false } = next;
        setTimeout(() => {
            this.readyState = 4;
            this.status = network ? 0 : status;
            this.statusText = network ? '' : String(status);
            this.#type = network ? null : type;
            this.#body = network ? '' : body;
            this.onreadystatechange?.();
            if (network) this.onerror?.();
        });
    }
}

globalThis.XMLHttpRequest = FakeXHR;
globalThis.HTMLFormElement = class {};
globalThis.window = { location: { href: 'http://test/' } };

const { default: Core } = await import('../src/core/index.js');

// Запускает запрос и собирает всё, что пришло в колбэки и в промис.
async function run(response, params = {}) {
    next = response;
    const seen = {};
    const req = Core.fetch({ url: '/x', ...params })
        .onSuccess(p => seen.success = p.data)
        .onFailed(p => seen.failed = { status: p.status, response: p.response })
        .onComplete(p => seen.complete = p.data);

    const timeout = new Promise(res => setTimeout(() => res('висит'), 200));
    seen.settled = await Promise.race([
        req.then(() => 'resolve', () => 'reject'),
        timeout,
    ]);
    return seen;
}

// ---------------------------------------------------------------------------
// Успех
// ---------------------------------------------------------------------------

let r = await run({ status: 200, type: 'application/json; charset=utf-8', body: '{"ok":1}' });
eq(r.success, { ok: 1 }, '200 + JSON → объект');
eq(r.settled, 'resolve', '200 → resolve');

r = await run({ status: 200, type: 'text/plain', body: 'hello' });
eq(r.success, 'hello', '200 + text → строка');

// ---------------------------------------------------------------------------
// Ошибка: тело разбирается так же, как при успехе
// ---------------------------------------------------------------------------

r = await run({ status: 422, type: 'application/json', body: '{"errors":{"name":["required"]}}' });
eq(r.failed, { status: 422, response: { errors: { name: ['required'] } } }, '422 + JSON → response объект');
eq(r.complete, { errors: { name: ['required'] } }, '422 → onComplete получает разобранное тело');
eq(r.settled, 'reject', '422 → reject');
eq(r.success, undefined, '422 → onSuccess не вызван');

r = await run({ status: 403, type: 'text/plain', body: 'forbidden' });
eq(r.failed, { status: 403, response: 'forbidden' }, '403 + text → response строка');

r = await run({ status: 422, type: 'application/problem+json', body: '{"title":"Invalid","errors":{"name":"required"}}' });
eq(r.failed, { status: 422, response: { title: 'Invalid', errors: { name: 'required' } } }, 'problem+json разбирается как JSON');

r = await run({ status: 200, type: 'application/vnd.api+json; charset=utf-8', body: '{"a":3}' });
eq(r.success, { a: 3 }, 'суффикс +json с параметрами');

r = await run({ status: 200, type: 'text/plain', body: 'see /json+x' });
eq(r.success, 'see /json+x', 'обычный текст остаётся строкой');

r = await run({ status: 500, type: 'application/json', body: 'not json' });
eq(r.failed, { status: 500, response: 'not json' }, 'битый JSON → исходный текст');

// ---------------------------------------------------------------------------
// response_type: responseText недоступен, промис всё равно завершается
// ---------------------------------------------------------------------------

r = await run({ status: 500, type: 'application/json', body: '{"error":"boom"}' }, { response_type: 'json' });
eq(r.settled, 'reject', '500 при response_type json → reject, а не зависание');
eq(r.failed, { status: 500, response: { error: 'boom' } }, '500 при response_type json → response из xhr.response');

r = await run({ status: 200, type: 'application/json', body: '{"a":2}' }, { response_type: 'json' });
eq(r.success, { a: 2 }, '200 при response_type json → xhr.response');

// ---------------------------------------------------------------------------
// Сетевая ошибка
// ---------------------------------------------------------------------------

r = await run({ network: true });
eq(r.failed, { status: 0, response: '' }, 'сеть → status 0, пустое тело');
eq(r.settled, 'reject', 'сеть → reject');

// ---------------------------------------------------------------------------
// encode: 'form' — PHP-нотация; без encode — как раньше
// ---------------------------------------------------------------------------

const ok = { status: 200, type: 'text/plain', body: '' };
const entries = body => [...body].map(([k, v]) => [k, v instanceof Blob ? 'blob' : v]);
const data = { RULES: [{ FROM: 'a', ON: true }, { FROM: 'b', ON: false }], DRIVERS: ['x', 'y'], EMPTY: [], N: null, U: undefined, F: new Blob(['1']) };

await run(ok, { method: 'POST', data, encode: 'form' });
eq([sent.body instanceof FormData, entries(sent.body)], [true, [
    ['RULES[0][FROM]', 'a'], ['RULES[0][ON]', '1'], ['RULES[1][FROM]', 'b'], ['RULES[1][ON]', '0'],
    ['DRIVERS[]', 'x'], ['DRIVERS[]', 'y'], ['N', ''], ['F', 'blob'],
]], 'encode form: POST → FormData с вложенностью, [] у примитивов, null → пусто');

await run(ok, { method: 'POST', data: { A: true, B: false }, encode: 'form', form_bool: ['Y', 'N'] });
eq(entries(sent.body), [['A', 'Y'], ['B', 'N']], 'form_bool: Y/N');

await run(ok, { url: '/x?p=1', data: { a: [1, 2], o: { k: 'v' } }, encode: 'form' });
eq(decodeURIComponent(sent.url), '/x?p=1&a[]=1&a[]=2&o[k]=v', 'encode form: GET → query с той же нотацией');

await run(ok, { url: '/x', data: { a: [1, 2] } });
eq(decodeURIComponent(sent.url), '/x?a=1,2', 'без encode GET как раньше');
await run(ok, { method: 'POST', data: { a: 1 } });
eq([sent.body, sent.headers['Content-Type']], ['{"a":1}', 'application/json'], 'без encode POST — JSON, как раньше');

// ---------------------------------------------------------------------------
// Core.fetch.with — база, заголовки, постоянные поля, колбэки
// ---------------------------------------------------------------------------

const order = [];
const api = Core.fetch.with({
    base: 'http://api.test/rest/', method: 'POST', encode: 'form', headers: { 'X-A': '1' },
    data: { sessid: 's1', mode: 'def' }, on_success: () => order.push('default'),
});

next = ok;
await api({ url: 'rules.save', data: { mode: 'own' }, headers: { 'X-B': '2' }, on_success: () => order.push('own') });
eq([sent.method, sent.url, sent.headers, entries(sent.body), order],
    ['POST', 'http://api.test/rest/rules.save', { 'X-A': '1', 'X-B': '2' }, [['sessid', 's1'], ['mode', 'own']], ['default', 'own']],
    'with: base, слияние заголовков и data, колбэки по умолчанию первыми');

const fd = new FormData();
fd.append('mode', 'form');
await api({ url: '/abs', data: fd });
eq([sent.url, entries(sent.body), [...fd].length], ['http://api.test/abs', [['mode', 'form'], ['sessid', 's1']], 1],
    'with: в FormData дописываются недостающие поля, исходная не меняется');

await api({ url: 'list', method: 'GET' });
eq(decodeURIComponent(sent.url), 'http://api.test/rest/list?sessid=s1&mode=def', 'with: GET без data — поля по умолчанию в query');

await Core.fetch({ url: '/plain' });
eq(sent.url, '/plain', 'обычный Core.fetch настройки with не получает');

// ---------------------------------------------------------------------------
// Транспорт: Core.xhr и параметр xhr
// ---------------------------------------------------------------------------

{
    let made = [];
    class MockXHR extends FakeXHR { constructor() { super(); made.push(this); } }
    let original = Core.xhr;
    Core.xhr = () => new MockXHR();
    r = await run({ status: 200, type: 'text/plain', body: 'via hook' });
    eq([r.success, made.length], ['via hook', 1], 'Core.xhr: запрос идёт через подменённую фабрику');
    r = await run({ status: 500, type: 'text/plain', body: 'bad' });
    eq(r.failed, { status: 500, response: 'bad' }, 'Core.xhr: ошибка разбирается так же');
    Core.xhr = original;

    made = [];
    r = await run({ status: 200, type: 'text/plain', body: 'once' }, { xhr: () => new MockXHR() });
    eq([r.success, made.length], ['once', 1], 'параметр xhr подменяет транспорт одного запроса');
    made = [];
    await run({ status: 200, type: 'text/plain', body: 'x' });
    eq(made.length, 0, 'после подмены глобальная фабрика не затронута');
}

// ---------------------------------------------------------------------------
// plural, escape
// ---------------------------------------------------------------------------

eq([0, 1, 2, 5, 11, 21, 22, 112, 1001, -3].map(n => Core.plural(n, 'файл', 'файла', 'файлов')),
    ['файлов', 'файл', 'файла', 'файлов', 'файлов', 'файл', 'файла', 'файлов', 'файл', 'файла'], 'plural: русские формы');
eq(Core.escape(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;', 'escape: все пять символов');
eq(Core.escape(null), '', 'escape: null → пустая строка');

// ---------------------------------------------------------------------------
// deepMerge — слияние конфигов
// ---------------------------------------------------------------------------

{
    const { deepMerge } = await import('../src/core/index.js');
    eq(Core.deepMerge === deepMerge, true, 'deepMerge: Core.deepMerge и именованный экспорт — одна функция');

    // Обычные объекты — вглубь: breakpoints из JSON не теряются от breakpoints из кода.
    const json = { loop: true, breakpoints: { 768: { slidesPerView: 2, spaceBetween: 16 }, 1280: { slidesPerView: 4 } } };
    const code = { breakpoints: { 768: { slidesPerView: 3 } } };
    eq(deepMerge(json, code), { loop: true, breakpoints: { 768: { slidesPerView: 3, spaceBetween: 16 }, 1280: { slidesPerView: 4 } } },
        'deepMerge: вложенные объекты сливаются по ключам');

    // Массивы и не-plain значения заменяются целиком.
    eq(deepMerge({ events: ['input', 'blur'] }, { events: ['change'] }), { events: ['change'] }, 'deepMerge: массив заменяется, а не сливается по индексу');
    class Point { constructor(x) { this.x = x; } }
    const p = new Point(2);
    eq(deepMerge({ at: { x: 1, y: 1 } }, { at: p }).at === p, true, 'deepMerge: экземпляр класса берётся как есть');
    eq(deepMerge({ at: p }, { at: { y: 3 } }).at, { y: 3 }, 'deepMerge: объект поверх экземпляра не сливается с ним');
    const date = new Date(0);
    eq(deepMerge({ d: { a: 1 } }, { d: date }).d === date, true, 'deepMerge: Date заменяет');
    eq(deepMerge({ a: { b: 1 } }, { a: null }), { a: null }, 'deepMerge: null заменяет');
    eq(deepMerge({ a: 1, b: { c: 2 } }, { a: undefined, b: { c: undefined } }), { a: 1, b: { c: 2 } }, 'deepMerge: undefined не перебивает');
    eq(deepMerge({ a: 1 }, null, undefined, { b: 2 }), { a: 1, b: 2 }, 'deepMerge: null и undefined среди источников пропускаются');
    eq(deepMerge(Object.assign(Object.create(null), { a: { b: 1 } }), { a: { c: 2 } }), { a: { b: 1, c: 2 } }, 'deepMerge: Object.create(null) — обычный объект');

    // Источники не меняются, вложенные объекты результата — новые.
    const base = { a: { b: 1 } }, over = { a: { c: 2 } };
    const merged = deepMerge(base, over);
    eq([base, over], [{ a: { b: 1 } }, { a: { c: 2 } }], 'deepMerge: источники не меняются');
    eq(merged.a !== base.a && merged.a !== over.a, true, 'deepMerge: вложенный объект результата — новый');
    eq(deepMerge(base).a !== base.a, true, 'deepMerge: один источник — глубокая копия обычных объектов');

    // Функции: вне `on` заменяются, под `on` вызываются по очереди.
    const calls = [];
    const one = () => calls.push('one'), two = () => calls.push('two');
    deepMerge({ render: one }, { render: two }).render();
    eq(calls.splice(0), ['two'], 'deepMerge: функция вне on заменяется');

    const ctx = { name: 'swiper' };
    const handlers = deepMerge(
        { on: { init(s) { calls.push(`a:${this.name}:${s}`); }, resize: one } },
        { on: { init(s) { calls.push(`b:${this.name}:${s}`); } } },
        { on: { init(s) { calls.push(`c:${this.name}:${s}`); } } },
    ).on;
    handlers.init.call(ctx, 1);
    handlers.resize();
    eq(calls.splice(0), ['a:swiper:1', 'b:swiper:1', 'c:swiper:1', 'one'], 'deepMerge: обработчики on — по очереди, this и аргументы общие');
    const nested = deepMerge({ thumbs: { on: { init: one } } }, { thumbs: { on: { init: two } } });
    nested.thumbs.on.init();
    eq(calls.splice(0), ['one', 'two'], 'deepMerge: on на любой глубине');
    eq(deepMerge({ on: { init: one } }, { on: { init: 'x' } }).on.init, 'x', 'deepMerge: не функция под on заменяет обработчик');

    // Результат цепочки — от позднего обработчика, как при замене.
    eq(deepMerge({ on: { b: () => 1 } }, { on: { b: () => 2 } }).on.b(), 2, 'deepMerge: результат позднего обработчика');
    eq(deepMerge({ on: { b: () => false } }, { on: { b: () => {} } }).on.b(), undefined, 'deepMerge: результат позднего, даже undefined');

    // Хуки вне on заменяются: их возврат значим (return false в before_*).
    eq(deepMerge({ before_show: () => false, handle_exception: one }, { before_show: () => true }).before_show(), true, 'deepMerge: before_show заменяется, не сцепляется');

    // Геттеры переносятся геттерами и не вычисляются при слиянии.
    let reads = 0, state = { n: 1 };
    const live = deepMerge({ n: 0, box: { a: 1 } }, { get n() { reads++; return state.n; } }, { get box() { reads++; return { b: 2 }; } }, { x: 1 });
    eq([reads, typeof Object.getOwnPropertyDescriptor(live, 'n').get], [0, 'function'], 'deepMerge: геттер не вычисляется и остаётся геттером');
    state.n = 5;
    eq([live.n, live.box], [5, { b: 2 }], 'deepMerge: геттер живой, объект-геттер не сливается с прежним');
    eq(deepMerge(live, { n: 7 }).n, 7, 'deepMerge: значение поверх геттера заменяет его');
    eq(deepMerge({ n: { a: 1 } }, { get n() { return 1; } }, { n: { b: 2 } }).n, { b: 2 }, 'deepMerge: объект поверх геттера геттер не вычисляет');

    // Замороженный источник: свойства результата записываемые.
    const frozen = deepMerge(Object.freeze({ a: 1, b: Object.freeze({ c: 1 }) }));
    frozen.a = 2; frozen.b.c = 3;
    eq(frozen, { a: 2, b: { c: 3 } }, 'deepMerge: результат из замороженного источника записываемый');
    eq(deepMerge([1, 2], { a: 1 }), { a: 1 }, 'deepMerge: массив как источник пропускается');

    // Булево и объект заменяют друг друга целиком (autoplay: false / { delay }).
    eq(deepMerge({ autoplay: false }, { autoplay: { delay: 1 } }).autoplay, { delay: 1 }, 'deepMerge: объект поверх false');
    eq(deepMerge({ autoplay: { delay: 1 } }, { autoplay: false }).autoplay, false, 'deepMerge: false поверх объекта');
    eq('loop' in deepMerge({}, { loop: undefined }), false, 'deepMerge: undefined не создаёт ключ');
    const map = new Map([[1, 2]]);
    eq(deepMerge({ m: { a: 1 } }, { m: map }).m === map, true, 'deepMerge: Map заменяет');

    // __proto__, constructor, prototype из JSON не попадают в результат и не меняют прототип.
    const polluted = deepMerge({}, JSON.parse('{"__proto__": {"hacked": true}, "constructor": {"prototype": {"hacked": true}}, "prototype": 1, "a": {"__proto__": {"x": 1}}}'));
    eq([polluted.hacked, ({}).hacked, Object.getPrototypeOf(polluted) === Object.prototype, Object.keys(polluted), Object.getPrototypeOf(polluted.a) === Object.prototype],
        [undefined, undefined, true, ['a'], true], 'deepMerge: __proto__, constructor и prototype пропускаются на любой глубине');
    // Унаследованное свойство результата не считается прежним значением.
    eq(typeof deepMerge({ on: { toString: () => 'x' } }).on.toString, 'function', 'deepMerge: on.toString — свой обработчик');
    eq(deepMerge({}, { on: { toString: () => 'x' } }).on.toString(), 'x', 'deepMerge: под on не сцепляется с Object.prototype');

    // Отдельный модуль merge отдаёт ту же функцию.
    const { default: mergeDefault, deepMerge: mergeNamed } = await import('../src/merge/index.js');
    eq([mergeDefault === deepMerge, mergeNamed === deepMerge], [true, true], 'deepMerge: модуль merge — та же функция');

    // Core.merge — прежнее имя той же функции: массивы заменяются, функции вне on не компонуются.
    eq(Core.merge === deepMerge, true, 'merge: Core.merge === deepMerge');
    eq(Core.merge({ a: [1, 2, 3] }, { a: [9] }), { a: [9] }, 'merge: массив заменяется целиком');
    eq(Core.merge({ f: () => ({ a: 1 }) }, { f: () => ({ b: 2 }) }).f(), { b: 2 }, 'merge: функции вне on заменяются, а не компонуются');
}

console.log(`core: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
