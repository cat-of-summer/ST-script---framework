# index.js

## Описание

`Core` — набор статических утилит: слияние конфигов и данных, случайные строки, UUID, склонение по числу, экранирование HTML, копирование в буфер обмена, скачивание файла и AJAX-обёртка `fetch`. Используется внутри других модулей библиотеки (например, `Loader` грузит данные через `Core.fetch`) и доступен снаружи.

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

### `Core.deepMerge(...configs)`

Слияние конфигов: дефолты, JSON-опции из разметки, параметры кода, повторный вызов для того же селектора. Та же функция, которой модули сливают параметры в `clone()` и `App.extend` сливает `events`; `Core.merge` - её прежнее имя. Одна реализация, три способа подключить:

```js
// отдельный модуль: без Core и DOM, меньше 1 КБ
import { deepMerge } from '@cat-of-summer/st-script/merge';   // или import deepMerge from …

// вместе с Core
import Core, { deepMerge } from '@cat-of-summer/st-script/core';
Core.deepMerge === deepMerge;   // true
```

```html
<!-- CDN: глобальная функция deepMerge; в core.min.js - Core.deepMerge -->
<script defer src="https://cdn.jsdelivr.net/npm/@cat-of-summer/st-script/dist/merge.min.js"></script>
```

Сигнатура: `deepMerge(...configs: object[]) => object`. Корневого входа `@cat-of-summer/st-script` у пакета нет, модули подключаются подпутями.

Сливает слева направо, возвращает новый объект, источники не меняет.

| Значение | Что происходит |
|---|---|
| Обычный объект (`{ … }`, `Object.create(null)`) | Сливается по ключам на любой глубине: `breakpoints`, `autoplay`, `limits`, `formats` |
| Массив | Заменяется целиком, а не по индексам |
| Элемент DOM, экземпляр класса, `Map`, `Date`, функция | Заменяется целиком, берётся как есть (по ссылке) |
| `undefined` | Не перебивает прежнее значение: `{ duration: undefined }` ничего не меняет. `null` перебивает |
| Функции под ключом `on` (на любой глубине) | Не заменяют друг друга, а вызываются по очереди: сначала из раннего конфига. `this` и аргументы общие. Результат - от позднего обработчика, как при замене |
| Функции вне `on` (`before_show`, `handle_exception`, `render`) | Заменяются: их возврат значим (`return false` в `before_*` отменяет действие), склеивать их нельзя |
| Геттер (`get label() {}`) | Переносится геттером и при слиянии не вычисляется: значение читается при обращении. Значение или объект поверх геттера заменяет его, не вычисляя |
| `null`, `undefined` или массив вместо конфига | Пропускается |
| Неперечислимые свойства источника | Переносятся с той же перечислимостью. Свойства-данные результата записываемые, даже из `Object.freeze` |
| Ключи `__proto__`, `constructor`, `prototype` (на любой глубине) | Пропускаются: JSON из разметки не подменит прототип результата и `Object.prototype` |
| Свойство, которого нет у результата, но есть у `Object.prototype` (`toString` под `on`) | Считается новым: с унаследованным не сцепляется |

```js
// Swiper: JSON-опции из разметки, дефолты проекта и код страницы
const params = deepMerge(
    { speed: 400, on: { init() { console.log('дефолт'); } } },
    JSON.parse(el.dataset.slider),        // { "breakpoints": { "768": { "slidesPerView": 2, "spaceBetween": 16 } } }
    { breakpoints: { 768: { slidesPerView: 3 } }, on: { init() { console.log('страница'); } } },
);
// breakpoints[768] = { slidesPerView: 3, spaceBetween: 16 }; init вызовет оба обработчика
```

Хуки st-script (`on_activate`, `before_show` и т. п.) лежат на верхнем уровне, а не под `on`, поэтому при слиянии заменяются: `clone({ on_activate })` подменяет хук исходного экземпляра.

Обычным считается объект с прототипом `Object.prototype` или `null` текущего окна. Вложенный объект из другого окна (`iframe`, `vm`) для него - чужой класс и заменяет целиком; сами конфиги-аргументы сливаются из любого окна.

### `Core.merge(...configs)`

`Core.merge` - то же, что `deepMerge` (`Core.merge === Core.deepMerge`), правила выше. До версии 1.12 сливал массивы по индексу и компоновал функции.

## Примеры

```js
// Глубокое слияние (Core.merge === Core.deepMerge)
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
