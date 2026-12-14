# app

## Обзор

`App` (`app.min.js`) — минималистичный реактивный фреймворк, основанный на [Custom Elements](https://developer.mozilla.org/ru/docs/Web/API/CustomElementRegistry). Каждый компонент — это нативный HTML-элемент `<st-app>`. Нет сборщиков, нет зависимостей, нет виртуального DOM — просто один файл и тег `<script>`.

**Ключевые возможности:**

- Реактивность через `Proxy` — DOM обновляется автоматически при изменении данных
- Батчировинг обновлений через `Promise.resolve()` — несколько мутаций за один тик сливаются в один проход
- Директивы шаблона: интерполяция `{{ }}`, `#if/#else-if/#else`, `#for` (с ключами `#key`), `#show`, `#class`, `#attr`, `#model`, `#html`, `@event`, `:attr`
- Вычисляемые свойства — геттеры с авто-трекингом зависимостей
- Двусторонняя привязка форм через `#model`
- Вложенные компоненты с реактивной передачей данных через `:attr`
- Переключение шаблонов на лету через `applyTemplate()`
- Наблюдатели через `watch()`

---

## Подключение

### Классический `<script>`

Достаточно одного тега. Никакого Node.js, Webpack или npm.

```html
<script src="https://cdn.jsdelivr.net/npm/@cat-of-summer/st-script/dist/app.min.js"></script>
```

Класс `App` и тег `<st-app>` становятся глобально доступны.

### ES-модуль (import)

```html
<script type="module">
    import App from '@cat-of-summer/st-script/app';

    App.create({
        app: 'counter',
        count: 0,
        template: `<button @click="count++">{{ count }}</button>`
    });
</script>
```

Или в отдельном `.js`-файле:

```js
import App from '@cat-of-summer/st-script/app';

export function initApp() {
    App.create({ app: 'myApp', /* ... */ });
}
```

> **Важно:** `<st-app>` регистрируется как Custom Element при загрузке класса — это происходит на уровне статического инициализатора (`static { customElements.define('st-app', this) }`). При ES-модульном импорте это отрабатывает автоматически в момент импорта.

> **Внимание при ES-модулях:** `<script type="module">` выполняется **после** парсинга DOM (defer по умолчанию). Если `<st-app>` находится в HTML выше `<script type="module">`, фреймворк дождётся регистрации компонента — элемент будет ждать вызова `App.create()`.

---

## App.create(options) — регистрация компонента

```js
App.create({
    app: 'myApp',         // обязательно — уникальный id
    template: `...`,      // HTML-шаблон
    setup() { ... },      // вызывается после init реактивности
    events: { },          // объект обработчиков событий компонента

    // произвольные реактивные свойства:
    count: 0,
    items: [],
    user: { name: 'Иван' },

    // методы:
    increment() { this.count++; },

    // вычисляемые свойства (геттеры):
    get total() { return this.items.length; }
});
```

| Поле | Тип | Описание |
|---|---|---|
| `app` | `string` | Уникальный идентификатор; совпадает со значением атрибута `app` на элементе |
| `template` | `string` | HTML-шаблон компонента. Если пустая строка — используется `innerHTML` элемента |
| `setup()` | `function` | Вызывается один раз после инициализации реактивности, до рендеринга. `this` — экземпляр компонента |
| `events` | `object` | Карта `{ eventName: handler }` — навешиваются через `addEventListener` на элемент |
| `...data` | `any` | Произвольные реактивные свойства. Примитивы, объекты и массивы — все становятся реактивными |
| `method()` | `function` | Метод компонента. Доступен в шаблоне и через `this` |
| `get prop()` | `function` | Вычисляемое свойство. Пересчитывается при изменении зависимостей. Доступно в шаблоне |
| `helpers` | `object` | Значения, видимые в шаблоне, но не реактивные: форматтеры, фасады модулей. См. "Помощники шаблона" |

> **Важно:** `App.create()` бросает ошибку, если приложение с таким `app` уже зарегистрировано.

**Зарезервированные имена.** `app`, `template`, `setup`, `events` и `helpers` - опции, а не данные: свойствами компонента они не становятся. Данные с таким именем (`events: []` - список событий для `<select>`) `App.create()` и `App.extend()` не примут. Если опция не того вида (`setup` не функция, `template` не строка, `events` или `helpers` не объект), бросается `TypeError` с подсказкой:

```
App.create("routes"): "events" - обработчики { имя: функция }, получен массив. Если это данные, переименуйте поле
```

Переименуйте поле (`mailEvents: []`). Если такое имя присвоить в `setup()` (`this.events = [...]`), предупреждение в консоли скажет, что имя занято опцией.

### Помощники шаблона: `helpers` и `App.helpers()`

Форматтеры и фасады, которые шаблон вызывает в `{{ }}` и обработчиках, не нужно класть в конфиг (там методы оборачиваются и вызов из обработчика перерисовывает их читателей) или в `window`:

```js
import { format } from './format.js';

App.helpers({ format });                // видно во всех приложениях

App.create({
    app: 'list',
    helpers: { Api },                   // видно только в этом приложении
    items: [],
});
```

```html
<span>{{ format.date(item.updated_at) }}</span>
<button @click="Api.reload()">Обновить</button>
```

Имя ищется по порядку: свойства компонента и переменные цикла, `helpers` конфига, `App.helpers()`, глобальные. Помощники не становятся свойствами элемента и ничего не перерисовывают сами. `App.extend` сливает `helpers` базового и нового конфига.

---

## App.extend(app, options) — расширение компонента

Создаёт новый компонент на основе существующего, переопределяя нужные поля. `events` сливаются, а не заменяются. Геттеры (вычисляемые свойства) переносятся как геттеры и в наследнике считаются от его данных.

```js
App.create({
    app: 'base',
    count: 0,
    label: 'База',
    template: `<p>{{ label }}: {{ count }}</p>`
});

App.extend('base', {
    app: 'extended',
    label: 'Расширенный',
    count: 100
});
```

```html
<st-app app="extended"></st-app>
<!-- Выведет: Расширенный: 100 -->
```

---

## App.toRaw(value) и App.snapshot(value) — данные без реактивности

Объекты и массивы конфига отдаются через `Proxy`. Чтобы отправить их на сервер, сравнить с исходником или сохранить копию:

- `App.toRaw(value)` — исходный объект под обёрткой, вложенные значения как есть. Значение без обёртки возвращается без изменений.
- `App.snapshot(value)` — глубокая копия без обёрток: массивы и простые объекты копируются, остальное (`Date`, `File`, `Map`, экземпляры классов) идёт как есть. Циклические ссылки сохраняются.

```js
const body = App.snapshot(this.form);       // вместо JSON.parse(JSON.stringify(this.form))
const changed = App.toRaw(this.item) !== original;
```

---

## Монтирование компонента

```html
<!-- Монтирование по id -->
<st-app app="counter"></st-app>

<!-- Компонент без App.create() — только атрибуты + innerHTML как шаблон -->
<st-app :title="Привет" :count="42">
    <h1>{{ title }}</h1>
    <p>Счётчик: {{ count }}</p>
</st-app>
```

### Атрибут `app`

Связывает HTML-элемент с конфигурацией, зарегистрированной через `App.create()`. Если элемент появляется в DOM раньше вызова `App.create()` — он ждёт регистрации.

---

## Реактивные данные

Все свойства, объявленные в `App.create()`, становятся реактивными автоматически:

- **Примитивы** (`number`, `string`, `boolean`) — отслеживаются по ключу
- **Объекты и массивы** — оборачиваются в `Proxy`. Работает на любой глубине вложенности
- **Функции** — оборачиваются в прокси, который тригерит зависимости после вызова

При изменении данных DOM обновляется асинхронно (батч через `Promise.resolve()`), поэтому несколько синхронных мутаций приводят к одному проходу обновлений.

```js
App.create({
    app: 'reactive',
    user: { profile: { name: 'Иван', age: 25 } },

    incrementAge() {
        this.user.profile.age++; // глубокое изменение — DOM обновится
    },

    template: `
        <div>
            <p>{{ user.profile.name }}, {{ user.profile.age }} лет</p>
            <button @click="incrementAge()">+1 год</button>
        </div>
    `
});
```

### Реактивные массивы

Все мутирующие методы массива (`push`, `pop`, `splice`, `shift`, `unshift`, `sort`, `reverse`) тригерят обновление DOM:

```js
this.items.push('новый элемент');   // ✓ реактивно
this.items.splice(2, 1);            // ✓ реактивно
this.items = [...this.items, 'x'];  // ✓ тоже работает
```

---

## Вычисляемые свойства (геттеры)

Геттеры автоматически отслеживают зависимости и пересчитываются при их изменении:

```js
App.create({
    app: 'form',
    username: '',
    email: '',
    agreed: false,

    get isValid() {
        // зависит от username, email, agreed — пересчитается при изменении любого из них
        return this.username.length >= 3
            && this.email.includes('@')
            && this.agreed;
    },

    template: `
        <div>
            <input #model="username" placeholder="Имя (мин. 3 символа)">
            <input #model="email" placeholder="Email">
            <label><input type="checkbox" #model="agreed"> Согласен</label>
            <button disabled="{{ !isValid }}">Отправить</button>
            <p #show="isValid" style="color:green">Форма валидна!</p>
        </div>
    `
});
```

> **Геттеры — read-only.** Присваивание в геттер не сработает. Для хранения состояния используйте обычное свойство.

---

## Директивы шаблона

### `{{ expr }}` — интерполяция

Вычисляет любое JS-выражение в контексте компонента (`this`). Поддерживается как в текстовых узлах, так и в значениях атрибутов.

```html
<!-- Текстовый узел -->
<p>Привет, {{ user.name }}!</p>
<p>Итого: {{ items.length * price }}</p>
<p>{{ isActive ? 'Включено' : 'Выключено' }}</p>
<p>{{ JSON.stringify(data, null, 2) }}</p>

<!-- В значении атрибута -->
<div class="badge-{{ status }}"></div>
<div style="color: {{ score > 90 ? 'green' : 'red' }}"></div>
<img src="{{ baseUrl + '/images/' + filename }}">
```

Если выражение вернёт `null` или `undefined` — выводится пустая строка.

> [!note] Порядок атрибутов не важен
> `#pre`, `#if` и `#for` обрабатываются раньше остальных атрибутов элемента, где бы они ни стояли. `<li class="{{ row.kind }}" #for="row in rows">` видит переменную цикла, `<b title="{{ x }}" #if="on">` связывается внутри ветки.

---

### `@event="statement"` — обработчики событий

Имя директивы — это имя DOM-события без `@`. Значение — JS-выражение (statement), выполняется в контексте компонента. Доступна переменная `$event` — нативный объект события.

```html
<button @click="count++">+1</button>
<button @click="increment()">Метод</button>
<input @keyup="if ($event.key === 'Enter') submit()">
<form @submit="$event.preventDefault(); save()">
<div @mousemove="updatePosition($event)">
```

**В циклах** `$index` и переменная цикла корректно захватываются замыканием:

```html
<li #for="item in items">
    <button @click="removeItem($index)">Удалить {{ item }}</button>
</li>
```

**Модификатор `.self`** — обработчик срабатывает, только если событие отправлено самим элементом (`$event.target` — этот элемент), а не всплыло от потомков:

```html
<!-- Только событие input, которое отправил сам компонент; нативный input из его полей не ловится -->
<st-app app="editor" @input.self="onEditorInput($event.detail)"></st-app>
```

Вешая обработчик на вложенный `<st-app>`, помните: нативные события его полей (`input`, `change`, `click`) всплывают до него. Для событий компонента используйте `.self` или имя, которое не совпадает с нативным (`commit`, `editor:save`).

---

### `#if="cond"` / `#else-if="cond"` / `#else` — условный рендеринг

Элемент добавляется в DOM только при выполнении условия. При ложном условии — удаляется, подписки очищаются. При каждом повторном показе ветка собирается заново из исходной разметки: состояние полей ввода внутри неё не сохраняется (для этого есть `#show`). `#else-if` и `#else` должны идти на **непосредственном следующем** соседнем элементе.

```html
<div #if="score >= 90">🌟 Отлично!</div>
<div #else-if="score >= 70">👍 Хорошо</div>
<div #else-if="score >= 50">⚠️ Удовлетворительно</div>
<div #else>❌ Плохо</div>
```

```html
<p #if="items.length === 0">Список пуст</p>
<ul #else>
    <li #for="item in items">{{ item }}</li>
</ul>
```

> **Отличие от `#show`:** при `#if` элемент физически удаляется из DOM. При `#show` — остаётся, но скрыт через `display: none`. Используйте `#if` когда нужно уничтожить дочерние компоненты; `#show` — когда нужна быстрая смена видимости.

---

### `#show="cond"` — видимость без удаления из DOM

```html
<div #show="isLoading">⏳ Загрузка...</div>
<p #show="items.length > 0">Найдено {{ items.length }} элементов</p>
<small #show="error">{{ error }}</small>

<!-- Опциональная цепочка работает нормально: -->
<ul #show="availablePages?.length">...</ul>
```

При `cond === false` устанавливает `style.display = 'none'`. При `true` — убирает этот стиль.

---

### `#class="{ 'имя': условие }"` — классы по условию

Ставит и снимает классы поверх статического `class` и `class="{{ }}"`:

```html
<li class="item" #class="{ 'item--active': selected === row.id, 'item--muted item--small': row.hidden }">
<b #class="[loading && 'is-loading', size]"></b>
```

- Объект: ключ — одно имя или несколько через пробел, значение — условие.
- Массив или строка: имена; ложные элементы массива пропускаются.
- Имена лежат в разметке литералами, поэтому их видит очистка неиспользуемого CSS. Склейка имени из частей (`'item--' + kind`) ей не видна.
- Не дублируйте в `#class` имя из статического `class`: при ложном условии оно снимется.

---

### `#attr="{ 'имя': значение }"` - атрибуты из выражения

Ставит атрибуты по значениям выражения, а не по строке в разметке. Нужна, когда разметку собирает шаблонизатор: Astro печатает `disabled="{{ busy }}"`, пришедший пропсом компонента, как голый `disabled` (для него атрибут булев), и выражение теряется. `#attr` такие шаблонизаторы не трогают.

```html
<button #attr="{ disabled: busy, title: hint, 'aria-selected': tab === 'rules' }">Сохранить</button>
<input type="checkbox" #attr.checked="row.on">
<svg #attr="{ viewBox: box }"></svg>
```

- Булевы атрибуты (список в разделе "Boolean-атрибуты") ставятся и снимаются по истинности значения. У `checked`, `selected` и `value` выставляется и свойство, как у привязки через `{{ }}`.
- Остальные: `null` и `undefined` снимают атрибут, иначе пишется `String(значение)`. Поэтому `'aria-selected': false` даёт `aria-selected="false"`, а не снимает атрибут.
- Имя, которое пропало из объекта при следующем вычислении, снимается.
- `#attr.имя="выражение"` - сокращение для одного атрибута. HTML-парсер приводит имена атрибутов к нижнему регистру, поэтому `#attr.viewBox` превратится в `viewbox`. Для имён с заглавными буквами (SVG) используйте объект.
- Классы - через `#class`, а не через `#attr`.

---

### `#for="item in collection"` — цикл

Работает с **массивами** и **объектами**.

#### Цикл по массиву

```html
<ul>
    <li #for="item in items">
        {{ $index + 1 }}. {{ item }}
        <button @click="items.splice($index, 1)">✕</button>
    </li>
</ul>
```

| Переменная | Значение |
|---|---|
| `item` | текущий элемент массива |
| `$index` | числовой индекс (0, 1, 2, …) |

#### Цикл по объекту

```html
<ul>
    <li #for="val in settings">{{ $key }}: {{ val }}</li>
</ul>
```

| Переменная | Значение |
|---|---|
| `val` | значение свойства объекта |
| `$key` | строковый ключ свойства |
| `$index` | порядковый номер итерации |

#### Вложенные циклы

```html
<div #for="group in groups">
    <h3>{{ group.name }}</h3>
    <ul>
        <li #for="item in group.items">{{ item }}</li>
    </ul>
</div>
```

> **Переменная цикла изолирована.** После завершения `#for` переменная `item` удаляется. Если у компонента есть одноимённое свойство — оно восстанавливается.

#### Ключи: `#key`

Без ключа любое изменение коллекции пересоздаёт все строки: поля ввода теряют фокус и набранный текст. С `#key` строки с тем же ключом переиспользуются, создаются только новые, удаляются только пропавшие:

```html
<li #for="row in rows" #key="row.id">
    <input #model="row.name">
</li>
```

Ключ должен быть уникален в пределах списка, на дубли выводится предупреждение.

Ключом может быть и сам элемент: `#key="row"`. Объекты сравниваются по ссылке на исходник, а не на прокси, поэтому строки без `id` (новые, ещё не сохранённые на сервере) не нужно помечать служебным полем:

```html
<li #for="row in rows" #key="row"><input #model="row.name"></li>
```

Одного совпадения ключа мало: строка переиспользуется, только если элемент - **тот же объект**. Позиция не важна. Строка, сдвинутая `unshift`, `splice` или сортировкой, переносится вместе с узлами, полями, фокусом и вложенными `<st-app>`: она получает новые `$index` и путь к элементу, её привязки перезапускаются. Если поле с фокусом пришлось переставить в DOM, фокус и выделение возвращаются ему.

> [!warning] Коллекция из метода или геттера, который каждый раз строит новые объекты
> `#for="row in visible()"`, где `visible()` возвращает `rows.map(r => ({ ...r }))`, копию через JSON или заново полученные с сервера данные, на каждом проходе отдаёт новые объекты. Ключи совпадают, но строки пересоздаются целиком: теряются фокус и набранный текст, анимации и прокрутка внутри строк "прыгают".
>
> Перебирайте реактивный список из конфига и меняйте его на месте (правка полей, `push`, `splice`). Фильтруйте через `#show` или `#if` внутри строки, а не новым массивом копий. Если данные приходят с сервера, переносите новые значения в существующие объекты, а не заменяйте их.

#### Двусторонняя привязка внутри цикла

Работает в рамках реактивного объекта:

```html
<li #for="todo in todos">
    <input type="checkbox" #model="todo.done">
    <span style="{{ todo.done ? 'text-decoration:line-through' : '' }}">{{ todo.text }}</span>
</li>
```

---

### `#model="prop"` — двусторонняя привязка

Синхронизирует поле формы с реактивным свойством. Тип преобразования зависит от типа элемента:

| Элемент / тип | Событие | Значение |
|---|---|---|
| `<input>` (text, email, …) | `input` | `string` |
| `<input type="number">`, `<input type="range">` | `input` | `number` (через `valueAsNumber`); пустое поле — `null` |
| `<input type="checkbox">` | `input` | `boolean` (`checked`) |
| `<input type="checkbox">`, в модели массив | `input` | массив `value` отмеченных флажков группы |
| `<input type="radio">` | `input` | `string` (`value` выбранного) |
| `<select>` | `change` | `string` (текущий `value`) |
| `<select multiple>` | `change` | массив `value` выбранных опций |
| `<textarea>` | `input` | `string` |

```html
<!-- text -->
<input type="text" #model="username">

<!-- число — автоматически парсится в Number -->
<input type="number" #model="age">
<input type="range" #model="volume" min="0" max="100">

<!-- checkbox — boolean -->
<input type="checkbox" #model="agreed">

<!-- select -->
<select #model="country">
    <option value="ru">Россия</option>
    <option value="us">США</option>
</select>

<!-- поле вложенного объекта -->
<input type="text" #model="user.profile.name">
```

`<select>` с опциями из `#for` работает: значение выставляется после отрисовки опций и сохраняется при их перерисовке.

**Множественный выбор.** У `<select multiple>` модель - массив значений выбранных опций. Флажки, у которых в модели массив, работают как группа: флажок отмечен, если его `value` есть в массиве, щелчок добавляет или убирает значение. Если в модели не массив, флажок остаётся `boolean`, как прежде.

```html
<select multiple #model="drivers">
    <option #for="d in allDrivers" value="{{ d.id }}">{{ d.name }}</option>
</select>

<label #for="tag in allTags"><input type="checkbox" value="{{ tag }}" #model="tags"> {{ tag }}</label>
```

Значения - строки из `value`: числа из модели сравниваются по строковому виду, а обратно приходят строками. Группа получает новый массив на каждый щелчок, а не правку на месте.

---

### `:attr="value"` — атрибуты с привязкой

Атрибуты, начинающиеся с `:`, передают данные в компонент. Атрибут `:step` задаёт свойство `step`, kebab-case переводится в camelCase: `:initial-count` → `initialCount`. Писать `:initialCount` бесполезно: браузер приводит имена атрибутов к нижнему регистру.

Строка атрибута приводится к **типу значения из конфига**:

| Значение в конфиге | Строка атрибута становится |
|---|---|
| строка (`pin: ''`) | строкой как есть: `"0123"` → `'0123'`, `"true"` → `'true'` |
| число (`port: 0`) | `Number(...)`; нечисловая строка остаётся строкой |
| `boolean` (`open: false`) | `false` для `"false"`, `"0"`, `"null"`, `"undefined"`, иначе `true` |
| объект или массив | `JSON.parse(...)` |
| свойства нет в конфиге или там `null` | угадывается по виду: `"true"`/`"false"` → `boolean`, `"42"` → `number`, разбираемое JSON → объект, иначе строка |

Модификатор после точки задаёт приведение явно и перекрывает тип из конфига: `.string`, `.number`, `.boolean`, `.json`. Свойство называется по имени до точки.

```html
<st-app app="settings" :pin="0123" :port="8080" :options.json='{"a":1}' :code.string="007"></st-app>
```

**Пустое значение.** Пустой атрибут при монтировании берёт значение из конфига (см. ниже). Если атрибут стал пустым позже, например `:value="{{ draft }}"` при `draft = ''`, свойство получает `''`, а нестроковое свойство получает `null`.

#### `:attr` без значения — значение из прототипа

Если атрибут `:prop` при монтировании указан **без значения**, фреймворк берёт значение свойства `prop` из конфигурации `App.create()`. Объекты при этом сериализуются в JSON и синхронизируются двусторонне:

```html
<!-- :options без значения — значение берётся из конфига App.create() -->
<st-app app="myApp" :options></st-app>
```

```js
App.create({
    app: 'myApp',
    options: { theme: 'dark', limit: 10 },  // ← этот объект будет подставлен
    template: `
        <input #model="options.theme">
        <p>Атрибут :options синхронизирован: {{ JSON.stringify(options) }}</p>
    `
});
```

#### Реактивная передача данных от родителя к ребёнку

Самый важный паттерн для вложенных компонентов. Значение атрибута интерполируется через `{{ }}`:

```html
<!-- В шаблоне родительского компонента -->
<st-app app="child" :count="{{ sharedCount }}" :name="{{ userName }}"></st-app>
```

При изменении `sharedCount` в родителе атрибут `:count` на дочернем элементе обновляется автоматически, дочерний компонент получает новое значение.

---

### Boolean-атрибуты

Следующие атрибуты обрабатываются как булевы: при falsy-значении атрибут **удаляется** из DOM, при truthy — **добавляется** (со значением `""`):

```
disabled, checked, readonly, required, selected, hidden, open, autofocus
```

```html
<!-- если isValid === false → атрибут disabled удалится из кнопки -->
<button disabled="{{ !isValid }}">Отправить</button>

<!-- если isRequired === true → добавится required="" -->
<input type="text" required="{{ isRequired }}">
```

У `checked` и `selected` атрибут задаёт только начальное состояние: после клика пользователя браузер смотрит на свойство. Поэтому привязка выставляет и атрибут, и свойство (`input.checked`, `option.selected`), и флажок продолжает следовать данным после щелчков. То же для `value="{{ }}"` у `<input>`: после ввода поле показывает свойство `value`, и привязка обновляет его, когда меняются данные.

Привязка односторонняя. Если пользователь снял флажок, а данные не изменились, флажок останется снятым. Чтобы состояние и поле совпадали, используйте `#model` или меняйте данные в обработчике (`@change="on = $event.target.checked"`).

Если разметку собирает шаблонизатор, который сам разбирает булевы атрибуты (Astro), пишите `#attr="{ disabled: !isValid }"`: строка `disabled="{{ }}"` до App может не дойти.

---

### `#html="expr"` — сырой HTML

Записывает результат выражения в `innerHTML` элемента. Директивы и `{{ }}` внутри вставленной разметки не обрабатываются.

```html
<div #html="captchaWidget"></div>
```

> [!warning]
> Только для доверенной разметки. Пользовательский ввод через `#html` — это XSS.

---

### `#once` — одноразовая обработка

Элемент обрабатывается единожды при первом рендеринге. Атрибут снимается, реактивных эффектов не создаётся:

```html
<p #once>Этот текст никогда не обновится: {{ initialValue }}</p>
```

---

### `#pre` — пропуск поддерева

Элемент и всё его содержимое пропускаются при обработке директив. Используется для встраивания `{{ }}` как буквального текста (например, в примерах кода):

```html
<pre #pre>
    Здесь {{ это }} не будет обработано как выражение
</pre>
```

---

## Жизненный цикл компонента

```
1. <st-app> добавлен в DOM  (connectedCallback)
      ↓
   Если <st-app> лежит внутри другого <st-app>, который ещё не взял шаблон, он ждёт:
   родитель заберёт эту разметку в шаблон и создаст копии заново.
      ↓
2. #boot() — копирование конфига, оборачивание данных в Proxy
      ↓
3. Диспатч события 'setup' → вызов setup()
      ↓
4. Применение атрибутов `:attr` (разбор, типизация, создание реактивных свойств)
      ↓
5. Рендеринг шаблона (applyTemplate)
      ↓
6. Атрибут `ready` на <st-app> и диспатч события 'rendered'
      ↓
7. MutationObserver следит за изменениями атрибутов `:*`
      ↓
8. После каждого прохода перерисовки - событие 'updated'
```

`updated` приходит после `rendered`, когда данные изменились и DOM их догнал: один раз на пачку изменений одного тика, без всплытия. Через него внешний код узнаёт, что разметка шаблона могла смениться: элементы `#if` и `#for` пересозданы, у модулей с `refresh()` появились новые узлы (см. "Модули внутри шаблона").

`teardown` приходит, когда компонент ушёл из DOM насовсем, до снятия привязок и без всплытия. В нём отпускают то, что компонент держит снаружи: слушатели на `document`, таймеры, модули. Если элемент вернут, `rendered` придёт снова.

```
9. <st-app> удалён из DOM  (disconnectedCallback)
      ↓
   Очистка откладывается на микрозадачу. Если элемент к этому моменту снова
   в DOM (перенос в другой контейнер, в Modal), ничего не снимается.
      ↓
   Иначе — событие 'teardown', затем очистка всех эффектов, подписок, слушателей событий
      ↓
10. Возврат в DOM после очистки — шаблон собирается заново.
    Подписки watch() из setup() не восстанавливаются: setup() повторно не вызывается.
```

### Состояния до готовности: `ready`, `cloak`, `busy`

До первой отрисовки в `<st-app>` лежит сырая разметка с `{{ }}`. Когда шаблон собран, на элемент ставится атрибут `ready`; перед повторной сборкой (`applyTemplate()`, возврат в DOM после очистки) он снимается и ставится снова. Скрытие до готовности даёт `cloak`: метка в разметке, и пока нет `ready`, всё содержимое `<st-app>` скрыто. Библиотека сама вставляет эти стили:

```css
st-app[cloak]:not([ready]) * { visibility: hidden !important; }  /* !important: перебивает и явный visibility: visible у потомков */
st-app[busy] { pointer-events: none; cursor: progress; }
```

Стили лежат в `<style data-st-app>` первым элементом `<head>`, вставляются один раз при загрузке модуля. Отключить: `<meta name="st-app-styles" content="off">` до скрипта. Тогда правила пишет проект.

```html
<st-app app="catalog" cloak>…{{ opt.label }}…</st-app>
```

Атрибут `busy` на `<st-app>` блокирует его (указатель не доходит до содержимого) и показывает курсор ожидания. Ставит его код приложения: `this.attrs.toggle('busy', true)` перед запросом и `false` после. Точечная блокировка внутри шаблона - поле конфига и `#attr`:

```html
<div #attr="{ 'aria-busy': busy }" #class="{ 'is-busy': busy }">
    <button #attr="{ disabled: busy }" @click="save()">Сохранить</button>
</div>
```

Для загрузки через Loader состояние запроса даёт его контейнер: `state="loading"` / `"loaded"`.

### Режим подсказок `debug`

Опечатка в поле (`{{ opt.lable }}`) или `#for` по ещё не загруженным данным молча дают пустое место. С `App.debug = true` (на все приложения) или атрибутом `<st-app debug>` (на одно) консоль предупреждает, когда выражение `{{ }}`, `#if`, `#else-if`, `#show`, `#class` или `#for` вернуло `undefined`, а `#for` получил не массив и не объект. Каждое выражение выводится один раз на приложение. Выражения с ошибкой исполнения (неизвестное имя) предупреждают всегда, режим для них не нужен. В боевой сборке режим выключайте: `undefined` у необязательного поля - обычное дело.

### Модули внутри шаблона

Toggle, Modal, Mask, Validator, Select, Shape, Uploader, Observer и Typograf находят свои элементы при создании. App пересоздаёт узлы `#if` и `#for`, и о новых узлах модуль не узнает сам. Модули об App не знают, связь - через общий контракт:

- элементы передаются селектором или функцией (`trigger: () => this.querySelectorAll('[role=tab]')`): их можно пересканировать;
- `refresh()` пересканирует: новые элементы привязывает, ушедшие из DOM отпускает;
- `destroy()` снимает всё.

```js
App.create({
    app: 'settings',
    tabs: ['rules', 'keys'],
    events: {
        rendered() {
            this.tabs_toggle = new Toggle({ trigger: () => this.querySelectorAll('[role=tab]'), group: 'radio', anchor: 'target' });
        },
        updated() { this.tabs_toggle.refresh(); },
    },
});
```

Строки `#for` с `#key` переносятся, а не пересоздаются, поэтому состояние модуля на них (активная вкладка, маска поля) переживает сортировку. Строка без ключа и ветка `#if` создаются заново, и модуль поднимает их с начальным состоянием из разметки. Таблица модулей и рецепт для Vue - в `docs/README.md`.

### setup()

`setup()` — правильное место для:
- вызовов `this.watch()`
- инициализации данных на основе переданных атрибутов
- первичного вызова `this.applyTemplate()`

```js
App.create({
    app: 'myApp',
    items: [],

    async setup() {
        // данные из :attr уже доступны здесь
        this.items = await fetch('/api/items').then(r => r.json());

        this.watch('items', (newVal) => {
            console.log('items changed:', newVal.length);
        });
    },

    template: `<ul><li #for="item in items">{{ item.name }}</li></ul>`
});
```

---

## watch() — наблюдатель изменений

```js
let unwatch = this.watch(source, callback, options?)
```

| Параметр | Описание |
|---|---|
| `source` | Что наблюдать (см. варианты ниже) |
| `callback(newVal, oldVal, unwatch)` | Вызывается при изменении; третий аргумент `unwatch()` — остановить наблюдение |
| `options.immediate` | `boolean` — вызвать `callback` сразу при подписке |
| `options.deep` | `boolean` — глубокое наблюдение за объектом/массивом |

Возвращаемое значение — функция `unwatch()`, вызов которой снимает подписку.

### Варианты `source`

#### Строка — имя свойства

```js
this.watch('count', (newVal, oldVal, unwatch) => {
    console.log(`count: ${oldVal} → ${newVal}`);

    // автоматически отменить наблюдение при достижении 10
    if (newVal >= 10) unwatch();
}, { immediate: true }); // ← вызвать callback сразу
```

#### Строка — путь к вложенному свойству

```js
this.watch('user.name', (newVal) => {
    console.log('Имя изменилось:', newVal);
});
```

#### Строка — глубокое наблюдение за объектом

```js
this.watch('user', (newVal, oldVal) => {
    // вызывается при изменении любого вложенного свойства
    console.log('Объект user изменился');
}, { deep: true });
```

#### Строка `'method()'` — перехват вызова метода

```js
this.watch('save()', (args, result, unwatch) => {
    console.log('save() вызван с аргументами:', args);
    console.log('Вернул:', result);
});
```

> `callback` при перехвате метода получает: `args` — массив аргументов, `result` — возвращённое значение (или Promise).

#### Функция-геттер

Автоматически отслеживает использованные реактивные свойства:

```js
this.watch(
    () => this.firstName + ' ' + this.lastName,  // ← геттер-вычисление
    (newFullName, oldFullName) => {
        console.log('ФИО изменилось:', newFullName);
    }
);
```

### Полный пример watch()

```js
App.create({
    app: 'watchDemo',
    count: 0,
    user: { name: 'Гость', role: 'user' },
    firstName: 'Иван',
    lastName: 'Петров',

    setup() {
        // 1. Наблюдение за примитивом, автостоп при 5
        this.watch('count', (newVal, oldVal, unwatch) => {
            console.log('[count]', oldVal, '->', newVal);
            if (newVal >= 5) unwatch();
        }, { immediate: true });

        // 2. Глубокое наблюдение за объектом
        this.watch('user', (n) => console.log('[user deep]', n), { deep: true });

        // 3. Путь к вложенному свойству
        this.watch('user.name', (n) => console.log('[user.name]', n));

        // 4. Функция-геттер
        this.watch(
            () => this.firstName + ' ' + this.lastName,
            (v) => console.log('[fullName]', v)
        );

        // 5. Перехват метода
        this.watch('save()', (args, result) => console.log('[save()]', result));
    },

    save() { return { ok: true, ts: Date.now() }; },

    template: `
        <div>
            <button @click="count++">count: {{ count }}</button>
            <input #model="user.name">
            <input #model="firstName"> <input #model="lastName">
            <button @click="save()">save()</button>
        </div>
    `
});
```

---

## applyTemplate() — переключение шаблонов

```js
this.applyTemplate(html?)
```

- `applyTemplate(htmlStr)` — применяет переданный HTML как шаблон. Старые эффекты и слушатели очищаются. **Базовый шаблон при этом не меняется.**
- `applyTemplate()` (без аргументов) — возвращается к базовому шаблону из `App.create()`.

Реактивные данные (`this.count`, `this.name`, и т.д.) **сохраняются** при любом переключении шаблона.

```js
const TMPL_LOADING = `
    <div style="text-align:center;padding:48px;">
        <p>⏳ Загрузка...</p>
    </div>`;

const TMPL_SETTINGS = `
    <div>
        <h3>⚙️ Настройки</h3>
        <label>Имя: <input #model="name"></label>
        <button @click="applyTemplate()">← Назад</button>
    </div>`;

App.create({
    app: 'app',
    name: 'Пользователь',

    setup() {
        // Показать экран загрузки, затем вернуться к основному
        this.applyTemplate(TMPL_LOADING);
        setTimeout(() => this.applyTemplate(), 1500);
    },

    template: `
        <div>
            <h3>🏠 Главный экран</h3>
            <p>Привет, {{ name }}!</p>
            <button @click="applyTemplate(TMPL_SETTINGS)">⚙️ Настройки</button>
        </div>
    `
});
```

---

## Вложенные компоненты

`<st-app>` можно вкладывать внутрь другого `<st-app>`: в строку `template` или в разметку родителя, которую он берёт шаблоном, в том числе внутрь `#for`. Вложенный компонент не отрисовывается, пока родитель не взял шаблон, поэтому каждая копия собирается из исходной разметки. Данные передаются через атрибуты `:attr`, события — через `dispatchEvent` и `@имя.self` (см. `@event`).

### Передача данных через `:attr="{{ expr }}"`

```js
// Родитель
App.create({
    app: 'parent',
    sharedCount: 0,
    userName: 'Пользователь',

    template: `
        <div>
            <p>Родитель: {{ sharedCount }}</p>
            <button @click="sharedCount++">+1</button>
            <input #model="userName">

            <!-- Передача реактивных значений дочернему компоненту -->
            <st-app app="child"
                :count="{{ sharedCount }}"
                :name="{{ userName }}">
            </st-app>
        </div>
    `
});

// Дочерний
App.create({
    app: 'child',
    count: 0,   // будет перезаписано из :count
    name: '',   // будет перезаписано из :name

    template: `
        <div style="border: 1px solid #ccc; padding: 10px; margin-top: 10px;">
            <p>Дочерний получил: count={{ count }}, name={{ name }}</p>
        </div>
    `
});
```

При изменении `sharedCount` или `userName` в родителе дочерний компонент автоматически получает новые значения.

### Трёхуровневая вложенность

```html
<!-- grandparent → parent2 → grandchild -->
<st-app app="grandparent"></st-app>
```

```js
App.create({
    app: 'grandparent', data: 42,
    template: `
        <div>
            <button @click="data = Math.random() * 100 | 0">🎲</button>
            <st-app app="parent2" :data="{{ data }}"></st-app>
        </div>
    `
});

App.create({
    app: 'parent2', data: 0,
    template: `<st-app app="grandchild" :data="{{ data }}"></st-app>`
});

App.create({
    app: 'grandchild', data: 0,
    template: `<p>Финальные данные: <strong>{{ data }}</strong></p>`
});
```

---

## innerHTML как шаблон

Если `template: ''` (или `template` не задан), а у элемента `<st-app>` есть содержимое — оно будет использовано как шаблон:

```html
<st-app app="inlineTemplate">
    <div>
        <h3>{{ title }}</h3>
        <input type="text" #model="message">
        <p>{{ message }}</p>
    </div>
</st-app>
```

```js
App.create({
    app: 'inlineTemplate',
    title: 'Заголовок',
    message: 'Привет!',
    template: ''   // ← пустой шаблон → берётся innerHTML
});
```

Также работает без `App.create()` совсем — тогда атрибуты `:attr` задают данные напрямую:

```html
<!-- Без App.create() — данные через атрибуты, шаблон из innerHTML -->
<st-app :name="Иван" :count="5">
    <p>{{ name }}: {{ count }}</p>
    <button @click="count++">+1</button>
</st-app>
```

---

## Публичный API экземпляра

### `this.watch(source, callback, options?)` — подробно описан выше

### `this.applyTemplate(html?)` — подробно описан выше

### `this.nextTick()`

Обновление DOM асинхронное: изменения копятся и применяются в микрозадаче. `nextTick()` возвращает промис, который разрешается, когда эффекты и колбэки `watch()` отработали и DOM соответствует данным:

```js
app.count = 5;
await app.nextTick();
app.querySelector('p').textContent; // '5'
```

Первую отрисовку компонента и вложенных `<st-app>` он не ждёт. Для неё есть событие `rendered`: подписка после отрисовки срабатывает сразу.

### `this.clone(options?)`

Создаёт копию компонента через `App.extend()`, используя `app` из текущего атрибута `app`:

```js
// Внутри метода компонента:
this.clone({ label: 'Клон', count: 999 });
```

### `this.unwatch()`

Снимает **все** активные наблюдатели, установленные через `watch()` на данном экземпляре — key-подписки, getter-эффекты и перехваты методов. Перехваченные методы восстанавливаются к своим оригинальным реализациям.

```js
setup() {
    this.watch('count', (n) => console.log('count:', n));
    this.watch('user', (n) => console.log('user:', n), { deep: true });
    this.watch('save()', (args, result) => console.log('saved:', result));

    // ... позже снять сразу все:
    this.unwatch();
}
```

> **Отличие от `unwatch()`, возвращаемой `watch()`:** вызов отдельной функции `unwatch` снимает одну конкретную подписку. `this.unwatch()` снимает сразу все.

### `this.hasWatchers()`

Возвращает `number` — суммарное количество активных наблюдателей (key-подписки + getter-подписки + перехваты методов). Полезно для отладки и условной проверки.

```js
setup() {
    this.watch('count', () => {});
    this.watch('name', () => {});
    this.watch('save()', () => {});

    console.log(this.hasWatchers()); // 3

    this.unwatch();
    console.log(this.hasWatchers()); // 0
}
```

### `this.watched(source, callback, options?)`

Комбинированный метод «заменить подписку»: сначала снимает все существующие подписки для указанного `source`, затем добавляет новую. Сигнатура и варианты `source` идентичны `watch()`.

Полезен при повторной инициализации — не допускает дублирования наблюдателей:

```js
// Обычный watch — при повторном вызове добавляет вторую подписку
this.watch('count', handlerA);
this.watch('count', handlerB); // теперь оба активны

// watched — автоматически снимает предыдущую перед добавлением
this.watched('count', handlerA);
this.watched('count', handlerB); // handlerA снят, активен только handlerB
```

```js
// Поддерживаются все варианты source:
this.watched('prop', callback);
this.watched('obj.nested', callback, { deep: true });
this.watched(() => this.a + this.b, callback);
this.watched('method()', (args, result) => { ... });
```

### `this.dispatchEvent(event, detail?, options?)`

Переопределённый `dispatchEvent`. Если первый аргумент — строка, создаёт и диспатчит `CustomEvent` (по умолчанию не всплывает, `cancelable: true`). Если передан готовый объект `Event` — диспатчит его напрямую. Возвращает `boolean` (результат нативного `dispatchEvent`).

```js
let ok = this.dispatchEvent('my-event', { value: 42 }, { bubbles: true });
if (ok) {
    // событие не было отменено через preventDefault()
}
```

```js
// Подписка слушателя:
document.querySelector('st-app').addEventListener('my-event', e => {
    console.log(e.detail.value); // 42
});
```

### `this.attrs` — объект для работы с атрибутами

| Метод | Описание |
|---|---|
| `this.attrs.get(name)` | `getAttribute(name)` |
| `this.attrs.set(name, value)` | `setAttribute(name, value)` |
| `this.attrs.remove(name)` | `removeAttribute(name)` |
| `this.attrs.has(name)` | `hasAttribute(name)` |
| `this.attrs.toggle(name, force?)` | переключить атрибут |
| `this.attrs.keys()` | массив имён всех атрибутов |
| `this.attrs.entries()` | массив пар `[name, value]` |

```js
setup() {
    // Чтение произвольных атрибутов, заданных на <st-app>
    let mode = this.attrs.get('data-mode') || 'default';
}
```

### `this.template` — геттер базового шаблона

Возвращает строку базового шаблона, установленного при инициализации:

```js
let baseHtml = this.template;
```

### `this.cycleAttribute(name, value1?, value2?)`

Переключает атрибут между `value1` и `value2`. Без значений — переключает наличие атрибута:

```js
this.cycleAttribute('data-mode', 'dark', 'light');
this.cycleAttribute('hidden');
```

`toggleAttribute(name, force?)` работает по стандарту: `el.toggleAttribute('hidden', false)` снимает атрибут. Вызов со строковыми значениями (`toggleAttribute('data-mode', 'dark', 'light')`) оставлен для совместимости и передаётся в `cycleAttribute`.

---

## Подводные камни

- **Шаблон и CSP.** Выражения компилируются через `new Function` и `with`, поэтому странице нужен `script-src 'unsafe-eval'`. Со строгим CSP `App` не работает.
- **Реактивны только поля конфига.** Свойство, которого нет в `App.create()` (`this.loaded = true` в `setup()`), шаблон прочитает, но при изменении не перерисует. При первом чтении такого свойства из шаблона в консоль выводится предупреждение. Объявите поле в конфиге (`loaded: false`). Для вычисляемого состояния используйте геттер или `watch(() => выражение, cb)`.
- **Молчаливый пустой результат.** Опечатка в имени поля даёт `undefined` и пустой блок без ошибки. Включите режим `debug` (см. "Режим подсказок").
- **Ожидание перерисовки.** После изменения данных DOM ещё старый. Перед проверкой DOM вызовите `await this.nextTick()`.
- **Имена переменных шаблона.** Выражения видят свойства компонента, в том числе унаследованные от `HTMLElement`: `id`, `title`, `hidden`, `children`, `dataset`, `remove()`, `append()`. Свойство конфига с таким именем перекрывает родное. А чтение неописанного в конфиге `title` вернёт атрибут элемента, а не `undefined`.
- **Сравнение по ссылке.** Вложенные объекты отдаются через `Proxy`. Для одного и того же пути прокси один, поэтому `items.indexOf(item)` внутри шаблона и методов работает. Сравнивать прокси с исходным объектом, переданным в конфиг, бесполезно: это разные ссылки. Исходник даёт `App.toRaw(value)`, копию без прокси — `App.snapshot(value)`.
- **Методы в шаблоне.** `{{ shown('rules') }}` перерисовывается, когда меняются реактивные поля, которые метод прочитал (`this.rules`, `this.query`): метод выполняется внутри выражения, и его чтения отслеживаются, как в геттере. Сам вызов из шаблона других перерисовок не порождает. Вызов метода из обработчика события или из кода перерисовывает выражения, которые этот метод вызывают. Состояние, от которого зависит результат, держите в реактивных полях: обычное свойство и `window` не отслеживаются.
- **`#if` пересоздаёт ветку.** Набранный текст и фокус внутри скрытой ветки теряются. Чтобы их сохранить, используйте `#show`.
- **Поле, которое само выключает свой `#if`.** Если условие ветки зависит от значения, которое правит поле внутри неё (`<textarea #if="!text || editing" #model="text">`), то на первом символе ветка пропадает и поле теряет фокус. Обработчики этого же события (`@input` на поле и на предках внутри ветки) всё равно вызываются, но вернувшаяся ветка — уже новое поле без фокуса. Флаг ставьте раньше, до изменения значения (`@focus="editing = true"` или `@beforeinput`), или используйте `#show`.
- **Списки с полями ввода - с `#key`.** Без ключа добавление строки пересоздаёт весь список. Ключ сохраняет строку, пока элемент - тот же объект, даже если строка сместилась. Нет `id` - ключом служит сам элемент: `#key="row"`. Метод, который каждый раз возвращает копии, пересоздаёт строки и с ключом (см. "Ключи: `#key`").
- **Имя данных совпало с опцией.** `events`, `helpers`, `template`, `setup`, `app` - опции `App.create()`. Данные с таким именем вызывают `TypeError` при регистрации, переименуйте поле.
- **Модули в шаблоне.** Toggle, Mask и другие модули не видят узлы, которые App создал после них. Вызывайте `refresh()` в событии `updated` (см. "Модули внутри шаблона").
- **Долгое отключение.** Если `<st-app>` вынули из DOM и вернули в другой задаче, шаблон собирается заново, а подписки `watch()` из `setup()` пропадают. Перенос в той же задаче (`append` в другой контейнер, в `Modal`) безопасен.

---

## Комплексные примеры

### Todo-список

```js
App.create({
    app: 'todo',
    todos: [
        { id: 1, text: 'Изучить фреймворк', done: true },
        { id: 2, text: 'Создать приложение', done: false }
    ],
    newTodo: '',
    filter: 'all',

    get filteredTodos() {
        if (this.filter === 'active')    return this.todos.filter(t => !t.done);
        if (this.filter === 'completed') return this.todos.filter(t => t.done);
        return this.todos;
    },

    get stats() {
        return {
            total:     this.todos.length,
            active:    this.todos.filter(t => !t.done).length,
            completed: this.todos.filter(t => t.done).length
        };
    },

    addTodo() {
        if (!this.newTodo.trim()) return;
        this.todos.push({ id: Date.now(), text: this.newTodo.trim(), done: false });
        this.newTodo = '';
    },

    removeTodo(id) {
        let idx = this.todos.findIndex(t => t.id === id);
        if (idx !== -1) this.todos.splice(idx, 1);
    },

    clearCompleted() {
        this.todos = this.todos.filter(t => !t.done);
    },

    template: `
        <div>
            <input #model="newTodo" placeholder="Что сделать?"
                   @keyup="if ($event.key === 'Enter') addTodo()">
            <button @click="addTodo()">➕ Добавить</button>

            <div style="margin: 10px 0;">
                <button @click="filter = 'all'">Все ({{ stats.total }})</button>
                <button @click="filter = 'active'">Активные ({{ stats.active }})</button>
                <button @click="filter = 'completed'">Завершённые ({{ stats.completed }})</button>
            </div>

            <ul>
                <li #for="todo in filteredTodos"
                    style="display:flex;align-items:center;gap:10px;">
                    <input type="checkbox" #model="todo.done">
                    <span style="{{ todo.done ? 'text-decoration:line-through;color:#999' : '' }}">
                        {{ todo.text }}
                    </span>
                    <button @click="removeTodo(todo.id)">🗑️</button>
                </li>
            </ul>

            <p #show="filteredTodos.length === 0" style="color:#999;">Задач нет</p>
            <button #show="stats.completed > 0" @click="clearCompleted()">
                Очистить завершённые
            </button>
        </div>
    `
});
```

### Вложенные реактивные объекты

```js
App.create({
    app: 'nested',
    user: {
        profile: { name: 'Иван', age: 25 },
        settings: { theme: 'dark', notifications: true }
    },

    toggleTheme() {
        this.user.settings.theme =
            this.user.settings.theme === 'dark' ? 'light' : 'dark';
    },

    template: `
        <div>
            <input #model="user.profile.name">
            <input type="number" #model="user.profile.age">
            <input type="checkbox" #model="user.settings.notifications">
            <button @click="toggleTheme()">Тема: {{ user.settings.theme }}</button>
            <pre>{{ JSON.stringify(user, null, 2) }}</pre>
        </div>
    `
});
```

### applyTemplate — многоэкранный интерфейс

```js
const TMPL_LOADING = `<div style="text-align:center;padding:48px;">⏳ Загрузка...</div>`;
const TMPL_SETTINGS = `
    <div>
        <h3>⚙️ Настройки</h3>
        <label>Имя: <input #model="name"></label>
        <select #model="theme">
            <option value="light">Светлая</option>
            <option value="dark">Тёмная</option>
        </select>
        <button @click="applyTemplate()">← Назад</button>
    </div>`;

App.create({
    app: 'screens',
    name: 'Пользователь',
    theme: 'light',
    counter: 0,

    setup() {
        this.applyTemplate(TMPL_LOADING);
        setTimeout(() => this.applyTemplate(), 1500);
    },

    template: `
        <div>
            <h3>🏠 Главный экран</h3>
            <p>Привет, {{ name }}! Счётчик: {{ counter }}</p>
            <button @click="counter++">+1</button>
            <button @click="applyTemplate(TMPL_SETTINGS)">⚙️ Настройки</button>
            <button @click="applyTemplate(TMPL_LOADING); setTimeout(() => applyTemplate(), 1500)">
                🔄 Перезагрузить
            </button>
        </div>
    `
});
```

---

## Быстрая шпаргалка

```html
<!-- Монтирование -->
<st-app app="myApp"></st-app>
<st-app app="myApp" :prop="value" :number="42" :flag="true"></st-app>

<!-- Интерполяция -->
{{ expression }}
{{ user.name }}  {{ count * 2 }}  {{ isOk ? 'да' : 'нет' }}

<!-- Условия -->
<div #if="a">A</div>
<div #else-if="b">B</div>
<div #else>C</div>

<!-- Цикл по массиву -->
<li #for="item in items">{{ $index }}: {{ item }}</li>

<!-- Цикл с ключом: строки переиспользуются -->
<li #for="row in rows" #key="row.id"><input #model="row.name"></li>
<li #for="row in rows" #key="row"><input #model="row.name"></li>  <!-- ключ - сам объект -->

<!-- Цикл по объекту -->
<li #for="val in obj">{{ $key }}: {{ val }}</li>

<!-- Видимость -->
<p #show="isVisible">текст</p>

<!-- Двусторонняя привязка -->
<input #model="name">
<input type="checkbox" #model="agreed">
<input type="number" #model="age">
<select #model="country">...</select>
<select multiple #model="drivers">...</select>              <!-- массив -->
<input type="checkbox" value="sms" #model="channels">      <!-- группа: массив -->

<!-- Атрибуты из выражения (шаблонизатор их не трогает) -->
<button #attr="{ disabled: busy, 'aria-selected': on }">…</button>
<input type="checkbox" #attr.checked="on">

<!-- События -->
<button @click="count++">+</button>
<button @click="doSomething()">действие</button>
<input @keyup="if ($event.key === 'Enter') submit()">

<!-- Реактивный атрибут (с интерполяцией) -->
<div class="item-{{ status }}"></div>
<button disabled="{{ !isValid }}">Отправить</button>

<!-- Передача данных дочернему компоненту -->
<st-app app="child" :value="{{ parentData }}"></st-app>

<!-- Сырой HTML (только доверенный) -->
<div #html="trustedHtml"></div>

<!-- Пропустить поддерево -->
<pre #pre>{{ не будет обработано }}</pre>
```

```js
// Регистрация
App.create({ app: 'id', prop: val, method() {}, get computed() {}, template: `...` });
App.extend('base', { app: 'derived', ...overrides });

// В setup() / методах:
this.watch('prop', (n, o, unwatch) => { ... }, { immediate: true, deep: false });
this.watch('prop.nested', callback);
this.watch(() => this.a + this.b, callback);
this.watch('method()', (args, result, unwatch) => { ... });

this.applyTemplate(htmlString);  // переключить шаблон
this.applyTemplate();            // вернуться к базовому

this.dispatchEvent('my-event', detail, { bubbles: true });
this.clone({ ...overrides });
this.unwatch();                  // снять все подписки
this.hasWatchers();              // число активных наблюдателей
this.watched('prop', callback);  // заменить подписку (без дублей)
this.attrs.get('name');
```
