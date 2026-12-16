# Loader.js

## Описание

Загружает список или одиночный контент через `Core.fetch`, нормализует ответ и
вставляет результат в контейнер. Один инстанс = один механизм: подгрузка
(«показать ещё»), фильтр, сортировка, детальный контент. Ответ может быть **HTML**
(`Document`), **JSON** (object/array) или **текст** — `Core.fetch` парсит по
`Content-Type`, а Loader сам определяет тип и подбирает обработку.

Класс ничего не слушает сам (imperative): всё через `load(params)`. Состояние запроса
не копится — каждый `load()` полностью задаёт параметры. Маппинг ответа описывается
декларативно (`source` + `multiple` + `render`), поведение — через хуки (`before_*`/`on_*`).

## Конструктор

```js
new Loader(params)
```

| Параметр | Тип | По умолчанию | Описание |
|---|---|---|---|
| `target` | `string\|function\|Element` | `null` | Контейнер на странице. Селектор и функцию пересчитывает `refresh()` |
| `source` | `string` | `null` | Где в ответе данные. **HTML** — CSS-селектор; **JSON** — dot-path (`'data.items'`) |
| `multiple` | `boolean` | `true` | `true` → массив элементов, `render` на каждый; `false` → один элемент, `render` один раз |
| `mode` | `'append'\|'replace'\|'prepend'` | `'append'` | Режим вставки по умолчанию |
| `allow_interrupt` | `boolean` | `false` | Разрешить новому `load()` аборт текущего запроса |
| `render` | `Function` | identity | `render(item, i)` → **Node**. Не-`Node` отбрасывается. Для JSON задаётся обязательно |
| `formats` | `object` | `{}` | Per-type оверрайды: `{ json:{…}, html:{…}, text:{…} }` (см. ниже) |

`this` во всех функциях-параметрах — инстанс `Loader` (доступны `this.params`, `this.html`).

### Извлечение данных (`source` + `multiple`)

Внутреннее, по типу ответа:

- **HTML**, `source` задан: `multiple` → `[...querySelectorAll(source)]`, иначе `querySelector(source)`.
- **HTML**, `source` пуст: `multiple` → дети корня ответа, иначе первый дочерний элемент.
- **JSON**, `source` задан: dot-path по объекту (`'products'`, `'data.items'`).
- **JSON**, `source` пуст: весь ответ.
- **text**: строка как есть.

При `multiple: true` ожидается массив (`render` зовётся `data.length` раз), при `false` —
`render(data)` один раз. Извлечённые данные живут только в рамках одного `load()` —
постоянного буфера нет.

### Per-type оверрайды (`formats`)

`formats[type]` (`type` = `'html' | 'json' | 'text'`) переопределяет параметры под конкретный
тип ответа. Один инстанс обслуживает оба формата без дублирования.

- **`render`, `source`, `mode`, `multiple`** — ветка перекрывает корень.
- **Хуки `on_load` / `before_paste` / `on_paste`** — *складываются*: сначала корневой, затем веточный.

Lifecycle-хуки `before_init` / `on_init` / `before_load` / `on_failed` / `on_complete` —
только корневые (тип ответа на этих этапах неизвестен).

### Поток обработки `load()`

`before_load(fetchParams)` → `Core.fetch` → определение типа → `data = extract(response)`
→ `data = on_load(response, data, request) ?? data` → `render` (`multiple` ? на каждый элемент : один раз)
→ `before_paste(nodes)` → вставка по `mode` → `on_paste(nodes, response)`;
`on_failed(payload)` при ошибке, `on_complete(payload)` всегда.

## Хуки

| Хук | Аргументы | Когда | Per-type |
|---|---|---|---|
| `before_init` / `on_init` | `config` | В конструкторе (можно править config до резолва `target`) | — |
| `before_load` | `fetchParams` | Перед запросом | — |
| `on_load` | `response, data, request` | После успеха, до рендера. Вернёт значение → заменит `data` (дедуп/фильтр/сорт); иначе сайд-эффекты | ✓ |
| `before_paste` | `nodes` | После рендера, до вставки | ✓ |
| `on_paste` | `nodes, response` | После вставки (вешать listeners) | ✓ |
| `on_failed` | `payload` | При ошибке/таймауте. Payload — как у `Core.fetch`: `{ status, status_text, response, request }`, `response` — разобранное тело ответа (JSON → объект) | — |
| `on_complete` | `payload` | По завершении (успех или ошибка) | — |

## Публичные методы и свойства

| Член | Возвращает | Описание |
|---|---|---|
| `load(urlOrParams)` | `this` | Запрос + вставка. `params` (кроме `mode`) уходят в `Core.fetch`. Строка = `{ url }` |
| `abort()` | `this` | Прервать текущий запрос |
| `refresh()` | `this` | Найти контейнер заново по `target`: прежний перерисовал App, Vue и т. п. Загрузка идёт в контейнер, найденный последним |
| `clone(params)` | `Loader` | Новый инстанс с унаследованными параметрами, переданные сливаются [глубоко](../../README.md#параметры-откуда-берутся-и-как-сливаются): `formats` - по типу и по параметру внутри типа, хуки заменяются |
| `loading` | `boolean` | Идёт ли запрос |
| `params` | `object` | Текущие не-функциональные параметры (без `formats`) |
| `Loader.html` | `Element` | Хелпер: html-строка/tagged template → первый Element |
| `Loader.find(el)` | `Loader` | Инстанс, владеющий элементом |
| `Loader.ready(el \| selector)` | `Promise<Loader>` | Инстанс, когда он возьмёт контейнер: сразу или позже, см. [`ready`](../../README.md#экземпляр-по-элементу-find-и-ready) |

`mode` в `load({ mode })` переопределяет и дефолт, и веточный `mode`. Остальные ключи
(`url`, `method`, `data`, `headers`, `timeout`, …) идут в `Core.fetch`; фильтр/сортировка/
страница передаются через `data` (для GET `Core.fetch` сам строит querystring).

На `target` выставляется атрибут `state` = `loading` / `loaded` (для CSS-индикации).

## Примеры

Список с догрузкой (`Показать ещё`): список ведёт Loader, а кнопка и состояние живут в `<st-app>`.
Loader дописывает карточки в контейнер вне шаблона приложения, хуки обновляют поля приложения:

```html
<div id="cards"></div>
<st-app app="more">
    <button #if="!done" #attr="{ disabled: busy }" @click="next()">Показать ещё</button>
</st-app>
```

```js
let more = null;                       // экземпляр <st-app>, берётся в setup

let cards = new Loader({
    target: '#cards',
    source: 'items',                   // JSON: { items: [...], has_more: true }
    render: p => Loader.html`<article class="card"><h3>${p.title}</h3><span>${p.price} €</span></article>`,
    on_load(response) { more.page++; more.done = !response.has_more; },
    on_complete()     { more.busy = false; },    // и при успехе, и при ошибке
});

App.create({
    app: 'more',
    page: 0, busy: false, done: false,
    setup() { more = this; },
    next() {
        this.busy = true;
        cards.load({ url: '/api/catalog', data: { page: this.page + 1 } });   // mode по умолчанию - append
    },
});
```

Для постраничной навигации вместо догрузки передайте `mode: 'replace'`: `cards.load({ url, data: { page }, mode: 'replace' })`.
Пока идёт запрос, повторный `load()` игнорируется (`allow_interrupt: false`), а на контейнере стоит `state="loading"`.

Один инстанс на HTML и JSON одновременно:

```js
let loader = new Loader({
    target: '.cards',
    on_paste: nodes => nodes.forEach(wireCard),   // общий для обоих форматов
    formats: {
        html: { source: '.card' },                                  // render = identity
        json: { source: 'products', render: p => Loader.html`
            <article class="card"><h3>${p.title}</h3><span>${p.price} €</span></article>` },
    },
});

loader.load({ url: '/catalog', data: { sort: 'price' }, mode: 'replace' }); // HTML или JSON — по Content-Type
loader.load({ url: '/catalog', data: { sort: 'price', page: 2 } });          // append
```

Детальный контент (один элемент, дописываем в существующий блок):

```js
let detail = new Loader({
    target: '#log',
    multiple: false,                 // ответ = один элемент
    mode: 'append',                  // дописываем, не перетираем
    formats: { json: { render: r => Loader.html(`<p>${r.message}</p>`) } },
});

detail.load('/api/next-message');
```
