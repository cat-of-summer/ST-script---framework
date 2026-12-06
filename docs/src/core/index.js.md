# index.js

## Описание

`Core` — набор статических утилит: глубокое слияние, случайные строки, UUID, склонение по числу, экранирование HTML, копирование в буфер обмена, скачивание файла и AJAX-обёртка `fetch`. Используется внутри других модулей библиотеки (например, `Loader` грузит данные через `Core.fetch`) и доступен снаружи.

Подключение:

```js
// ESM / npm
import Core from '@cat-of-summer/st-script/core';
```

```html
<!-- CDN / IIFE: объявляет глобальный Core -->
<script defer src="dist/core.min.js"></script>
```

## Публичные статические методы

### `Core.merge(...objects)`

Глубокое слияние. Принимает любое количество аргументов и сливает их слева направо, возвращая новый объект (входы не мутируются).

- Обычные объекты и массивы сливаются рекурсивно; массивы — overlay по индексу (`[1,2,3]` + `[9]` → `[9,2,3]`).
- Если на одном ключе с обеих сторон оказались функции — они компонуются: результат вызывается с теми же аргументами и сам сливается.
- Во всех остальных случаях (скаляры, `null`, несовпадающие типы, экземпляры классов, `Date`) побеждает позднее значение.

### `Core.getRandomChars(params?)`

Случайная строка на `crypto.getRandomValues`.

| Параметр | По умолчанию | Описание |
|---|---|---|
| `params.length` | `16` | Длина строки |
| `params.characters` | `A-Za-z0-9` | Набор символов |

### `Core.uuid(version?)`

UUID в каноническом виде `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`.

| `version` | Что выдаёт |
|---|---|
| `7` (по умолчанию) | UUIDv7: первые 48 бит — время `Date.now()` в мс, остальное случайно. Сортируется по времени создания |
| `4` | UUIDv4: полностью случайный |

### `Core.plural(n, one, few, many)`

Форма слова по числу, правила русского языка:

```js
Core.plural(1, 'файл', 'файла', 'файлов');   // 'файл'
Core.plural(3, 'файл', 'файла', 'файлов');   // 'файла'
Core.plural(11, 'файл', 'файла', 'файлов');  // 'файлов'
```

### `Core.escape(text)`

Экранирует `& < > " '` для вставки строки в HTML (`innerHTML`, `#html` в App). `null` и `undefined` дают пустую строку.

### `Core.copy(text)`

Копирует строку в буфер обмена, возвращает `Promise<boolean>`. Вне защищённого контекста (сайт по http не на localhost) Clipboard API недоступен — тогда копирование идёт через скрытое поле и `document.execCommand('copy')`, а фокус возвращается туда, где был. Вызывать из обработчика действия пользователя: без него браузер копирование запрещает.

### `Core.download(content, filename, type?)`

Отдаёт строку или `Blob` файлом через временную ссылку `<a download>`. `type` — MIME-тип для строки, по умолчанию `text/plain`.

```js
Core.download(key, 'access.key');
Core.download(JSON.stringify(data), 'export.json', 'application/json');
```

### `Core.fetch(params)`

Обёртка над `XMLHttpRequest`, а не над браузерным `fetch`. Возвращает объект `api`: у него есть методы промиса (`then`, `catch`, `finally`), а также отмена запроса и подписка на события - см. [возвращаемый объект](#возвращаемый-объект-api). Сам запрос уходит в микрозадаче (`queueMicrotask`), поэтому обработчики событий можно навешивать цепочкой сразу после вызова.

Аргументом можно передать как объект параметров, так и `HTMLFormElement` — тогда `url`, `method` и `data` берутся из атрибутов формы (`action`, `method`) и её полей, включая скрытые.

**Параметры (`params`):**

| Параметр | По умолчанию | Описание |
|---|---|---|
| `url` | `window.location.href` | Адрес запроса |
| `method` | `'GET'` | HTTP-метод (приводится к верхнему регистру) |
| `data` | `null` | Тело запроса: объект, `FormData` или `HTMLFormElement` |
| `headers` | `{}` | Заголовки запроса |
| `timeout` | `0` | Таймаут в мс (`0` - без таймаута) |
| `response_type` | `''` | `responseType` для XHR (`'json'`, `'blob'` и т.п.) |
| `encode` | `''` | `'form'` - объект в `data` отправляется формой с PHP-нотацией вложенности, см. ниже |
| `form_bool` | `['1', '0']` | Как кодировать `true` и `false` при `encode: 'form'`; для Bitrix - `['Y', 'N']` |
| `xhr` | `Core.xhr` | Фабрика `XMLHttpRequest` для этого запроса, см. "Подмена транспорта" |

**Обработка тела (`data`):**

- `FormData` - отправляется как есть.
- `HTMLFormElement` - `url`/`method` подхватываются из атрибутов формы, тело собирается в `FormData`.
- Обычный объект при `GET` - сериализуется в query-строку `ключ=значение`, тело становится `null`. Массив превращается в строку через запятую (`a=1,2`), вложенный объект не раскладывается.
- Обычный объект при остальных методах - отправляется как JSON; если `Content-Type` не задан, выставляется `application/json`.

**`encode: 'form'` - бэкенд ждёт форму, а не JSON** (`$_POST` в PHP, Bitrix). Объект раскладывается в пары, как их собрал бы PHP из полей формы:

```js
Core.fetch({
    url: '/ajax/rules.php',
    method: 'POST',
    encode: 'form',
    form_bool: ['Y', 'N'],
    data: { RULES: [{ FROM: 'a', ACTIVE: true }], DRIVERS: ['smtp', 'log'] },
});
// RULES[0][FROM]=a  RULES[0][ACTIVE]=Y  DRIVERS[]=smtp  DRIVERS[]=log
```

- Вложенные объекты и массивы объектов получают индексы (`RULES[0][FROM]`), массив примитивов - `[]` (`DRIVERS[]`).
- `true`/`false` - по `form_bool`, `null` - пустая строка, `undefined` пропускается, `Date` - `toISOString()`, `File` и `Blob` идут как есть.
- Пустой массив не отправляется: в форме его не выразить, PHP не увидит ключ.
- При `POST` и других методах с телом получается `FormData`, при `GET` - query-строка с той же нотацией.
- `FormData` и форма при `encode: 'form'` отправляются как есть.

### `Core.fetch.with(defaults)`

Настроенный `Core.fetch`: база API, постоянные заголовки и поля (`sessid` в Bitrix) без обёртки вокруг каждого вызова. Возвращает функцию с той же сигнатурой, что `Core.fetch`.

```js
const api = Core.fetch.with({
    base: '/bitrix/services/main/ajax.php/',
    method: 'POST',
    encode: 'form',
    form_bool: ['Y', 'N'],
    data: { sessid: BX.bitrix_sessid() },
    on_failed: ({ status }) => status == 401 && location.reload(),
});

api({ url: 'rules.save', data: { RULES: rows } }).then(({ data }) => …);
```

- `base` разрешает непустой `url` по правилам ссылок: `'rules.save'` → `…/ajax.php/rules.save`, `'/other'` - от корня сайта, полный адрес - как есть. Пустой `url` по-прежнему означает текущую страницу.
- `headers` сливаются, заголовки вызова перекрывают заголовки по умолчанию.
- `data` по умолчанию дописывается: в объект - полями, которых в нём нет; в `FormData` и форму - ключами, которых нет (исходная `FormData` не меняется). Без `data` в вызове уходят поля по умолчанию. Строка в `data` отправляется как есть.
- Колбэки по умолчанию выполняются первыми, затем колбэки вызова.
- Остальные параметры вызова перекрывают параметры по умолчанию.

Настройки действуют только на вызовы через `api`. Глобального состояния нет: модули, которые сами вызывают `Core.fetch` (Loader, app/form), их не получают.

**Подмена транспорта.** Все запросы идут через `Core.xhr()`: по умолчанию это `new XMLHttpRequest()`. Присвойте `Core.xhr = () => new MockXHR()`, и мок получит запросы `Core.fetch`, `Loader` и `app/form`: один хук вместо перехвата каналов по отдельности. Для одного вызова подойдёт параметр `xhr`. Объект должен вести себя как `XMLHttpRequest`: `open`, `setRequestHeader`, `send`, `abort`, `getResponseHeader`, `status`, `responseText`/`response`, `onreadystatechange`, `onerror`, `ontimeout`.

**Разбор ответа** — одинаковый для успеха и ошибки: `data` в `on_success`/`on_complete` и `response` в `on_failed` получаются одним и тем же способом.

- Задан `response_type` — берётся `request.response` (для `'json'` это уже объект или `null`).
- Иначе по заголовку `Content-Type`: `*/json` и `*+json` (`application/problem+json`) → `JSON.parse` (тело, которое не разобралось, остаётся строкой), `*/xml` → `Document` (XML), `*/html` → `Document` (HTML), иначе — текст.

**Колбэки** можно задать как в `params`, так и навесить методами возвращаемого объекта:

| Параметр `params` | Метод | Когда вызывается | Payload |
|---|---|---|---|
| `before_send` | `.beforeSend(cb)` | Перед отправкой | `params` |
| `on_send` | `.onSend(cb)` | Сразу после `send()` | `{ detail: params }` |
| `on_success` | `.onSuccess(cb)` | Статус 2xx | `{ data, request }`, `data` — разобранное тело |
| `on_complete` | `.onComplete(cb)` | Запрос завершён (`readyState` 4) — при любом статусе, включая сетевую ошибку | `{ data, request }`, `data` — разобранное тело |
| `on_failed` | `.onFailed(cb)` | Не-2xx, сетевая ошибка, таймаут, исключение при подготовке | `{ status, status_text, response, request }` |

Поля payload `on_failed`:

- `response` — разобранное тело ответа (см. выше): сервер ответил на 422 JSON-ом — придёт объект, текстом — строка.
- `status` — HTTP-статус; `0` при сетевой ошибке и таймауте (тело тогда пустое); `undefined`, если исключение случилось до отправки — в этом случае `response` содержит само исключение, а `request` отсутствует.

#### Возвращаемый объект (`api`)

- `.then(onFulfilled, onRejected)`, `.catch(onRejected)`, `.finally(fn)` - успех резолвит `{ data, request }`, ошибка реджектит payload `on_failed`.
- `.abort()` - прерывает запрос: промис реджектится со `status: 0`, как при сетевой ошибке, `on_failed` и `on_complete` вызываются.
- `.beforeSend / .onSend / .onSuccess / .onComplete / .onFailed` - регистрируют дополнительные обработчики, возвращают `api` (можно чейнить).

Сам `api` - не `Promise` (`api instanceof Promise === false`), а thenable: объект с методом `then`. Для языка этого достаточно - `await Core.fetch(...)`, `Promise.all([...])` и возврат из `.then` другого промиса работают с ним как с промисом.

`.then`, `.catch` и `.finally` возвращают **обычный `Promise`**. Поэтому, чтобы переделать результат - достать `data`, превратить отказ в свою ошибку, - достаточно цепочки; оборачивать вызов в `new Promise((resolve, reject) => ...)` не нужно:

```js
// результат — Promise с телом ответа, отказ — своя ошибка
const load = url => Core.fetch({ url }).then(
    ({ data }) => data,
    ({ status, response }) => { throw new ApiError(status, response); },
);
```

У этого `Promise` уже нет `abort()` и методов событий - они есть только у самого `api`. Нужна отмена - сохранить `api` в переменную до `.then`:

```js
const query = Core.fetch({ url: '/api/search', data: { q } });
query.then(({ data }) => render(data));
// ...
query.abort();
```

`abort()` действует только после того, как запрос ушёл, то есть с микрозадачи. Вызов в том же синхронном коде, что и `Core.fetch(...)`, запрос не отменяет.

## Примеры

```js
// Глубокое слияние
const defaults = { a: 1, b: { c: 10, d: 20 } };
const overrides = { b: { c: 99 }, e: 5 };
const result = Core.merge(defaults, overrides);
// { a: 1, b: { c: 99, d: 20 }, e: 5 }

// Случайная строка и UUID
const id = Core.getRandomChars({ length: 8 }); // 'aB3xKpQm'
const key = Core.uuid();                       // '019a…-…' (v7)

// Запрос с колбэками в параметрах
Core.fetch({
    url: '/api/users',
    method: 'POST',
    data: { name: 'Alex' },
    on_success: ({ data }) => console.log(data),
    // сервер отвечает на 422 JSON-ом { errors: {...} } — response уже объект
    on_failed:  ({ status, response }) => status == 422 && show_errors(response.errors),
});

// Цепочка и Promise-интерфейс
Core.fetch({ url: '/api/users', response_type: 'json' })
    .onSuccess(({ data }) => render(data))
    .catch(({ status_text }) => console.error(status_text));

// Отправка формы как есть
Core.fetch(document.querySelector('form'))
    .then(({ data }) => console.log(data), ({ response }) => console.error(response));
```
