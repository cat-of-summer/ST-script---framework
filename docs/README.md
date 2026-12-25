<!-- DOCGEN:START -->
# ST-script---framework

## Папки

- [src](src/)

<!-- DOCGEN:END -->

## Документация

Документация по каждому классу лежит рядом с его исходником — в
[`src/<модуль>/index.js.md`](src/). Сборка и способы подключения (npm / CDN,
ESM / IIFE) описаны в корневом [`README.md`](../README.md) репозитория.

## Подключение (кратко)

Пакет: **`@cat-of-summer/st-script`**. Сборка кладёт в `dist/` две версии каждого
модуля — ESM (`*.esm.min.js`) и IIFE/глобал (`*.min.js`).

```html
<!-- CDN, обычный скрипт (глобал window.Modal) -->
<script defer src="https://cdn.jsdelivr.net/npm/@cat-of-summer/st-script/dist/modal.min.js"></script>

<!-- CDN, ES-модуль -->
<script type="module">
  import Modal from 'https://cdn.jsdelivr.net/npm/@cat-of-summer/st-script/dist/modal.esm.min.js';
</script>
```

```js
// npm
import Modal from '@cat-of-summer/st-script/modal';
```

Полный список модулей и примеры - в корневом `README.md` и в `docs/src/`.

## Параметры: откуда берутся и как сливаются

Модуль читает параметры из конструктора: data-атрибутов и JSON-опций в разметке он не разбирает.
Исключение - атрибуты отдельных элементов: `target=""` у триггера Toggle, `mask=""` у поля,
`observe-*` у Observer, `shape-<брейкпоинт>` у Shape, `glass-*` у Glass, `:prop` у `<st-app>`. Такой атрибут
перекрывает параметр для одного элемента и ни с чем не сливается. Слияние источников:

| Источник | Как сливается |
|---|---|
| Дефолты модуля + параметры конструктора | По верхнему уровню: параметры плоские. Вложенные дефолты дописываются по ключам: `limits` у Uploader, `rules` у Typograf. `breakpoints` у Shape и Glass - шкала целиком: своя заменяет шкалу st-style |
| `clone(params)` | Глубоко, по правилам [`Core.deepMerge`](src/core/index.js.md#coredeepmergeconfigs): обычные объекты (`groups` у Mask, `overrides` у Typograf, `formats` у Loader) - по ключам, массивы и элементы - целиком, `undefined` не перебивает. Хуки (`on_*`, `before_*`) заменяются. Целиком заменяются и значения, которые задаются одним куском: `mask` у Mask, `breakpoints` у Shape и Glass |
| `App.extend(app, options)` | Поля - заменяются (это данные компонента), геттеры переносятся геттерами. `helpers` - по ключам. `events` - по ключам, а обработчик с тем же именем **не вытесняет** базовый, а вызывается после него |
| Повторный `new X(...)` на тех же элементах | Параметры не сливаются. Mask, Validator, Uploader бросают ошибку; Select, Observer, Typograf пропускают занятый элемент с предупреждением в консоли, Shape и Glass - молча; Toggle привязывает триггер второй раз (два экземпляра с разным `action` на одном триггере допустимы), и оба обработчика срабатывают. Перед созданием проверьте `X.find(el)` или соберите параметры заранее в один объект |

Шаблону, который собирает параметры из нескольких мест (дефолты проекта, JSON из разметки,
код страницы), нужен тот же порядок: собрать один объект через `deepMerge` и создать
компонент один раз.

```js
import { deepMerge } from '@cat-of-summer/st-script/merge';   // или Core.deepMerge
import Toggle from '@cat-of-summer/st-script/toggle';

const params = deepMerge(defaults.toggle, JSON.parse(el.dataset.toggle || '{}'), pageConfig);
if (!Toggle.find(el.querySelector('[trigger]'))) new Toggle({ ...params, trigger: () => el.querySelectorAll('[trigger]') });
```

`deepMerge` склеивает и обработчики под ключом `on` (как у Swiper), поэтому подходит и для
параметров сторонних библиотек.

## Экземпляр по элементу: `find` и `ready`

У каждого модуля, который берёт элементы страницы, есть два статических метода:

- **`X.find(el | селектор)`** - экземпляр, который уже взял элемент, или `undefined`. Синхронно.
- **`X.ready(el | селектор, { signal }?)`** - `Promise` с экземпляром. Если элемент уже взят -
  разрешается сразу, иначе - когда модуль его возьмёт: в конструкторе или в `refresh()`.
  Селектор сверяется с каждым взятым элементом, поэтому элемента может ещё не быть в DOM.
  `signal` (`AbortController`) снимает ожидание, промис отклоняется с `AbortError`. Неверный
  селектор - `SyntaxError`, не элемент и не строка - `TypeError`.

```js
// обёртка шаблона создаст вкладки позже - код страницы ждёт, а не лезет в el.toggle
const tabs = await Toggle.ready('#product [role=tab]');
tabs.activate('#tab-reviews');

// окно по id контента
const modal = await Modal.ready('#callback');
const answer = await modal.open();
```

Какой элемент передавать - тот, что модуль берёт себе:

| Модуль | Элемент |
|---|---|
| Toggle | Триггер (не контейнер группы и не панель) |
| Modal | Контент окна (`content`), а также его `modal`, `overlay`, `area`, `container` |
| Select | Исходный `<select>` и созданные `select-container`, `select-trigger`, `select-options` |
| Mask, Validator | Поле |
| Uploader, Loader | Корень загрузчика, контейнер списка |
| Observer, Shape, Glass, Typograf | Элемент из `target` |
| App | Сам `<st-app>`: он и есть экземпляр. `App.ready(el \| селектор)` ждёт первой отрисовки (атрибут `ready`, событие `rendered`) |

При сборке из исходников (`src/index.js`) реестр владельцев общий для всех модулей; `ready`
проверяет класс, поэтому `Validator.ready(input)` не разрешится маской на том же поле.

## Модули в динамическом DOM (App, Vue и др.)

Модули находят свои элементы при создании. Если разметку потом перерисовывает `<st-app>`, Vue или
свой код, новые узлы модуль сам не увидит. Модули об App и Vue не знают; связь - через общий
контракт:

- **элементы - селектором или функцией.** `target` (у Toggle и Modal - `trigger`) принимает
  функцию, которая возвращает элементы: `() => root.querySelectorAll('[role=tab]')`. Селектор и
  функцию можно пересчитать; готовый список элементов - нет;
- **`refresh()`** пересчитывает: элементы, ушедшие из DOM, отпускает (снимает обработчики и
  наблюдателей), новые привязывает. Возвращает экземпляр;
- **`destroy()`** снимает всё, когда компонент уходит.

| Модуль | `refresh()` | Что делает |
|---|---|---|
| Toggle | да | Триггеры: снять ушедшие, привязать новые, открыть вкладку из hash, пересчитать индикатор |
| Modal | да | Привязать новые триггеры |
| Mask, Validator | да | Поля: отпустить ушедшие, привязать новые |
| Select | да | Без аргумента - ещё и поднять новые `<select>`, отпустить ушедшие |
| Shape, Glass, Observer, Typograf | да | Элементы: отпустить ушедшие, взять новые, пересчитать |
| Uploader | да | Корни загрузчика; содержимое корня ведёт сам Uploader, перерисовывать его снаружи нельзя |
| Loader | да | Найти контейнер заново |
| Route | не нужен | Слушает клики на `document` |
| Cookie, st_button_widget, st_links_widget | не нужен | Строят свою разметку и в чужой не живут |

**`<st-app>`** сообщает о перерисовке событием `updated`:

```js
App.create({
    app: 'settings',
    tabs: ['rules', 'keys'],
    events: {
        rendered() {
            this.tabs_toggle = new Toggle({ trigger: () => this.querySelectorAll('[role=tab]'), group: 'radio' });
        },
        updated() { this.tabs_toggle.refresh(); },
    },
});
```

**Vue** - те же три шага в хуках компонента:

```js
const root = ref(null);
let tabs;
onMounted(() => { tabs = new Toggle({ trigger: () => root.value.querySelectorAll('[role=tab]'), group: 'radio' }); });
onUpdated(() => tabs.refresh());
onBeforeUnmount(() => tabs.destroy());
```

Состояние модуля живёт в узлах (`state`, привязанная маска). Если фреймворк пересоздаёт узел, модуль
поднимает новый с начальным состоянием из разметки. Сохранить состояние помогают ключи: строку
`#for` с `#key` App переносит, а не пересоздаёт; во Vue - `:key`.
