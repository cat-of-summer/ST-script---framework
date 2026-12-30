# form.js

## Обзор

`form` — приложение-расширение для `st_app`, которое берёт на себя всю механику HTML-формы: валидацию, отправку через XHR, заполнение полей и обработку ответа сервера. Подключается как обычное `st_app`-приложение и настраивается через метод `configure()`.

**Ключевые возможности:**

- Отправка формы через XHR без перезагрузки страницы
- Гибкая валидация: встроенная браузерная + кастомные функции на любые поля
- Заполнение полей любого типа через `fill()`: text, checkbox, radio, select, file (File, data-URL, URL)
- Управление полями: добавление, удаление, сброс
- Полная событийная модель для формы и каждого поля
- Автоматическое переключение `enctype` при наличии `<input type="file">`
- Обработка серверного редиректа через `{ redirect: '...' }` в ответе

---

## Подключение в HTML

```html
<st-app app="form">
    <form action="/submit" method="post">
        <input type="text" name="name" required>
        <input type="email" name="email" required>
        <button type="submit">Отправить</button>
    </form>
</st-app>
```

> Внутри `<st-app app="form">` обязан находиться элемент `<form>`. Если в форме есть `<input type="file">`, `enctype="multipart/form-data"` устанавливается автоматически.

> [!warning] Разметка формы — это шаблон `st_app`
> Всё содержимое `<st-app>` проходит через шаблонизатор: `{{ … }}` в тексте и атрибутах
> вычисляется, атрибуты на `@` становятся обработчиками, на `#` — директивами (`#if`, `#for`,
> `#model`…), на `:` — привязками. Фигурные скобки в подсказках, `@` и `#` в именах атрибутов
> внутри формы легко превращаются в директиву случайно. Участок, который должен остаться как есть,
> пометьте `#pre` (см. «Директивы шаблона» в документации `st_app`).

---

## configure(config)

Главная точка настройки. Вызывается на элементе `<st-app>`.

```js
form.configure({
    setup() { /* вызывается после рендеринга */ },
    validate: { /* валидаторы */ },
    form:  { /* обработчики событий формы */ },
    field: { /* обработчики событий полей */ },
});
```

| Ключ | Тип | Описание |
|---|---|---|
| `setup` | `function` | Вызывается один раз после рендеринга формы. `this` — элемент `<st-app>`. Если форма уже отрендерена — запускается немедленно через `queueMicrotask` |
| `validate` | `object` | Объект `{ selector: fn(field) => string }`. Функция возвращает строку ошибки или `''` при успехе |
| `form` | `object` | Обработчики событий формы — ключи совпадают с именами событий без префикса `form:` |
| `field` | `object` | Обработчики событий полей — ключи совпадают с именами событий без префикса `field:` |

`configure()` можно вызывать и после того, как форма отрендерена: подписка на `setup` в таком случае
срабатывает сразу, через `queueMicrotask`, и обработчики навешиваются.

---

## Жизненный цикл

### Инициализация

1. `App.create(form)` регистрирует приложение. Элемент `<st-app app="form">` получает методы и
   свойства конфигурации (`action`, `method`, `headers`, `validators`, `configure()`…) —
   с этого момента `configure()` можно вызывать.
2. Событие `setup`: сначала `setup` самого приложения (заводит хранилище валидаторов), затем
   подписки, сделанные через `configure()` — они навешивают `validate`, `form`, `field`.
3. Применяются атрибуты `:action`, `:method`, `:headers` на элементе.
4. Рендер шаблона — содержимое `<st-app>` проходит через шаблонизатор `st_app`.
5. Событие `rendered`: приложение находит `<form>`, ставит `enctype`/`action`/`method`,
   скрывает слот `[form-done]`, навешивает слушатели `input`/`focus`/`invalid`/`submit` и
   валидаторы. После этого вызывается `setup` из `configure()` — поля уже в DOM.

При перерендере шаблона шаг 5 повторяется; `setup` из `configure()` — нет (`once`).

### Слияние настроек

| Что | Источники по порядку, последний побеждает |
|---|---|
| `action`, `method`, `headers` | значение в `App.create` (`null`) → атрибут `:action`… на элементе → присваивание в коде |
| `validate` | вызовы `configure()` / `validate()` сливаются [`deepMerge`](../../core/index.js.md#coredeepmergeconfigs) по ключу-селектору: функция по тому же ключу заменяет прежнюю, `undefined` ничего не меняет, `null` снимает валидатор |
| `form`, `field` | **не заменяются, а накапливаются**: каждый `configure()` добавляет свои обработчики, они вызываются в порядке вызовов |

> [!warning] Одно поле — один валидатор
> Если поле подходит под несколько ключей `validate`, действует функция последнего из них.
> Проверки одного поля собирайте в одну функцию.

> [!note] `App.extend('form', …)` с `events` дополняет обработчики формы
> Свой `events.rendered` вызывается после `rendered` самой формы, а не вместо него. `setup`
> в `App.extend` заменяет setup формы - свою инициализацию передавайте через
> `configure({ setup })` или `addEventListener('rendered', …)`.

### Отправка

```
submit
 ├─ валидаторы → есть ошибки → form:invalid ──(не отменено)──→ reportValidity() → field:invalid × N
 └─ ошибок нет → form:before_send → запрос → form:send
                  ├─ 2xx, в ответе { redirect } → form:redirect → form:complete → переход (если redirect не отменён)
                  ├─ 2xx                          → form:success → done() (если не отменено) → form:complete
                  └─ не 2xx / сеть                → form:failed → form:errors, если в ответе есть errors → form:complete
```

> [!note] Без `novalidate` нативные ограничения проверяет браузер — до `submit`
> Если у полей есть `required`, `pattern`, `type="email"` и т. п., а у `<form>` нет `novalidate`,
> браузер при невалидном поле не пускает событие `submit`: приходят только `field:invalid`,
> а `form:invalid` и кастомные валидаторы не срабатывают. Чтобы все ошибки шли одной дорогой через
> `form:invalid`, ставьте `<form novalidate>` — нативные ограничения при этом всё равно
> учитываются в `form:invalid`.

Что отменяет `e.preventDefault()`:

| Событие | Отменяет |
|---|---|
| `form:invalid` | браузерный `reportValidity()` (и, значит, `field:invalid`) |
| `field:invalid` | всплывающее сообщение браузера у поля |
| `form:redirect` | переход по `redirect` |
| `form:success` | показ слота `[form-done]` |
| `form:errors` | вывод ошибок по полям |

У остальных событий `preventDefault()` ни на что не влияет.

---

## События формы (form:*)

Подписываются через ключ `form` в `configure()` или напрямую через `addEventListener('form:*', handler)`.

| Событие | `e.detail` | Описание |
|---|---|---|
| `before_send` | `{ url, method, headers, data: FormData }` | Вызывается перед отправкой. Можно мутировать `data` (добавлять поля в FormData), изменять `url`, `method`, `headers` |
| `send` | `{ detail }` | Запрос отправлен |
| `success` | `{ data, request }` | Сервер вернул успешный ответ. Если обработчик не вызвал `e.preventDefault()` и в `<st-app>` есть слот `[form-done]` — форма скрывается, слот показывается (см. «Экран после отправки») |
| `failed` | payload | Запрос завершился ошибкой |
| `errors` | `{ errors, message, status, request }` | В ответе с ошибкой есть объект `errors`. Приходит после `failed`, `errors` можно менять; `e.preventDefault()` отменяет вывод (см. «Ошибки сервера») |
| `complete` | `{ data, request }` | Вызывается всегда после завершения (кроме случая редиректа) |
| `redirect` | `{ url, data, request }` | Ответ сервера содержит `{ redirect: '...' }`. Если обработчик не отменяет событие — браузер выполняет редирект |
| `invalid` | `{ errors }` | Форма не прошла валидацию. `errors` — объект `{ fieldName: validationMessage }`. Если обработчик вызывает `e.preventDefault()` — браузерный `reportValidity()` не вызывается |
| `reset` | — | Форма сброшена через `reset()` |

> `data` в событиях — результат разбора ответа: объект, если сервер вернул JSON, иначе строка.  
> `request` — объект `XMLHttpRequest` с полями `status`, `statusText`, `responseText`.

---

## События полей (field:*)

Подписываются через ключ `field` в `configure()` или напрямую через `addEventListener('field:*', handler)`.

| Событие | `e.detail` | Описание |
|---|---|---|
| `input` | `{ field, name, value }` | Пользователь ввёл данные. Для чекбоксов `value` — `boolean` |
| `focus` | `{ field, name, value }` | Поле получило фокус |
| `invalid` | `{ field, name, value }` | Поле не прошло валидацию при сабмите. Если обработчик вызывает `e.preventDefault()` — браузерное всплывающее сообщение подавляется |

> [!note] Отмена — через `e.preventDefault()`, а не `return false`
> Обработчики навешиваются через `addEventListener`, и возвращаемое значение браузер игнорирует.
> Все события `form:*` и `field:*` создаются с `cancelable: true`.

> `field:input` приходит и от полей с маской (`Mask`): после своей правки маска сама шлёт
> всплывающий `input`. Если маска не пропустила символ и значение не изменилось, события нет.

---

## Свойства

Можно задавать программно на элементе до или после `configure()`.

| Свойство | Тип | По умолчанию | Описание |
|---|---|---|---|
| `action` | `string\|null` | `null` | Переопределяет атрибут `action` формы |
| `method` | `string\|null` | `null` | Переопределяет атрибут `method` формы |
| `headers` | `object\|null` | `null` | Дополнительные HTTP-заголовки запроса |
| `form` | `HTMLFormElement` | — | Ссылка на внутренний элемент `<form>` (read-only) |
| `is_done` | `boolean` | `false` | Открыт экран "Спасибо": форма спрятана `done()`, слот `[form-done]` показан (read-only). Без слота - всегда `false` |

---

## Методы API

### fields(selector?)

Возвращает массив элементов формы. Без аргумента — все поля. Аргумент может быть именем поля (`name`) или CSS-селектором.

```js
form.fields();                        // все поля формы
form.fields('email');                 // поля с name="email"
form.fields('[type="phone"], [type="tel"]'); // по CSS-селектору
```

### field(selector)

Возвращает первое найденное поле или `null`.

```js
const emailInput = form.field('email');
```

### appendField(name, value, options?)

Если поле с таким именем уже существует — обновляет его `value` и применяет `options` к элементу. Если нет — создаёт элемент и добавляет в форму.

`options.tag` задаёт тег создаваемого элемента (по умолчанию `'input'`). По умолчанию `type="hidden"`, но можно переопределить через `options`. Ключ `tag` удаляется из `options` до применения к элементу.

```js
form.appendField('sessid', BX.bitrix_sessid());
form.appendField('source', 'organic', { type: 'text' });
form.appendField('note', '', { tag: 'textarea', rows: 3 });
form.appendField('city', '', { tag: 'select' });
```

### removeField(name)

Удаляет поле и связанный с ним `<label>` (если есть).

```js
form.removeField('promo_code');
```

### resetField(name)

Сбрасывает конкретное поле. Корректно обрабатывает checkbox, radio, file, multiple select.

```js
form.resetField('phone');
form.resetField('agree'); // checkbox → unchecked
```

### reset()

Сбрасывает всю форму через нативный `form.reset()` и генерирует событие `form:reset`.

```js
form.reset();
```

### fill(data)

Заполняет поля формы переданным объектом. Ключи — имена полей (`name`).

```js
form.fill({
    name: 'Иван',
    agree: true,
    rating: '4',
    tags: ['js', 'css'],  // multiple select или checkbox-группа
});
```

Поддерживаемые типы значений по типу поля:

| Тип поля | Допустимое значение |
|---|---|
| `text`, `textarea`, и др. | `string` |
| `checkbox` | `boolean`, `string` (сравнивается с `value`), `string[]` (для группы) |
| `radio` | `string` (сравнивается с `value` каждого radio) |
| `select[multiple]` | `string[]` |
| `file` | `File`, data-URL (`data:mime;base64,...`), URL-строка (загружается через `fetch`) |

### validate(validators)

Добавляет или обновляет валидаторы программно. Словарь сливается с прежним через
[`deepMerge`](../../core/index.js.md#coredeepmergeconfigs): функция по тому же ключу заменяет прежнюю,
`undefined` ничего не меняет, `null` снимает валидатор с полей ключа - их проверяют только нативные
ограничения.

```js
form.validate({
    '[type="tel"]': input => /^\+421/.test(input.value) ? '' : 'Неверный формат',
});

form.validate({ '[type="tel"]': null });   // снять
```

### hide() / show()

Скрывает или показывает элемент `<st-app>`.

```js
form.hide();
form.show();
```

### done(state = true)

Переключает форму и слот `[form-done]`: `done()` скрывает `<form>` и показывает слот,
`done(false)` — наоборот. Вызывается сам после `form:success`; вручную нужен, чтобы вернуть
форму. Без слота в `<st-app>` ничего не делает. Текущее состояние - свойство `is_done`.

```js
form.done(false); // снова показать форму
```

---

## Ошибки сервера

Ответ не 2xx с объектом `errors` раскладывается по полям сам:

```json
{ "message": "Проверьте поля", "errors": { "phone": "Неверный номер", "tags.0": ["Пусто"] } }
```

```html
<form action="/submit" method="post" novalidate>
    <input name="phone">
    <p form-error="phone" id="phone-error" hidden></p>

    <p form-error role="alert" hidden></p>
</form>
```

- Текст идёт в слот `[form-error="имя"]`, а если его нет - в общий `[form-error]`. Туда же попадают
  ошибки полей, которых нет в форме. Поле получает `aria-invalid` и `aria-describedby` (если у слота есть `id`),
  первое поле с ошибкой - фокус. Оформление - по `[aria-invalid]` и `[form-error]`.
- Имена вложенных полей - `tags.0` или `tags[0]`; ошибка элемента списка подходит полям `tags[]`.
- Ввод снимает ошибку этого поля и общую, новая отправка и `reset()` - все.
- Если в форме есть хотя бы один слот `[form-error]`, проверка до отправки пишет туда же вместо подсказки
  браузера, и `field:invalid` не приходит. Форме нужен `novalidate`.
- `errors` списком или его отсутствие - только `form:failed`.

Вручную: `form.showErrors({ phone: 'Неверный номер', '': 'Общая ошибка' })` возвращает имена, для
которых поля в форме нет; `form.clearErrors('phone')` снимает ошибку поля, `form.clearErrors()` - все.

---

## Экран после отправки

Разметка «Спасибо» кладётся в `<st-app>` **рядом с `<form>`, а не внутрь неё** — иначе скроется
вместе с формой. Атрибут `form-done` делает её слотом: до успеха приложение держит её скрытой
(`hidden`), после `form:success` прячет `<form>` и показывает слот.

```html
<st-app app="form">
    <form action="/feedback" method="post">
        …
    </form>

    <div form-done>
        <p>Спасибо! Мы свяжемся с вами.</p>
        <button type="button" @click="done(false)">Отправить ещё</button>
    </div>
</st-app>
```

- Переключение идёт атрибутом `hidden`: анимацию или другое оформление задавайте через
  `[form-done]:not([hidden])` и `form[hidden]` в своих стилях. Если у слота или формы в CSS
  задан `display` (`flex`, `grid`…), он перебивает `hidden` — добавьте
  `[form-done][hidden], st-app form[hidden] { display: none }`.
- Не показывать слот в конкретном случае — `e.preventDefault()` в обработчике `success`.
- `reset()` слот не прячет: форму можно очистить сразу после успеха, не теряя экран «Спасибо».
- Если спрятать нужно весь блок вокруг `<st-app>` (карточку, модалку), это по-прежнему делается
  в обработчике `success` — слот отвечает только за содержимое `<st-app>`.

### Форма в модалке

Форма не знает, что лежит в модалке: после успеха она остаётся на экране "Спасибо", и при
следующем открытии окна пользователь увидит его снова. Вернуть форму - дело закрытия окна:
в хуке `on_hide` модалки (или на событии `modal:hidden`) проверить `is_done` и вызвать `done(false)`.
`reset()` рядом очищает поля: отправленное повторно не нужно. Если окно закрыли, не отправив форму,
`is_done` равно `false` - набранное остаётся черновиком до следующего открытия.

```js
new Modal({
    content: '#feedback',
    trigger: '[open-feedback]',
    on_hide() {
        let form = this.content.querySelector('st-app[app="form"]');
        if (form.is_done) { form.done(false); form.reset(); }
    },
});
```

Если модалку и форму настраивают в разных местах (окно - общий компонент, форма - своя), то же
делается из формы, через событие окна - оно всплывает от содержимого окна до документа:

```js
form.configure({
    setup() {
        document.addEventListener('modal:hidden', e => {
            if (e.target.contains(this) && this.is_done) { this.done(false); this.reset(); }
        });
    },
});
```

Именно закрытие, а не `before_show`: возврат в `before_show` идёт в момент открытия, и на время
анимации показа виден был бы ещё старый экран. После закрытия окно невидимо, и смена незаметна.

---

## Валидация

Валидаторы задаются объектом `{ selector: fn }`:

```js
{
    '[type="tel"]': input => /^\+421\s\d{3}/.test(input.value.trim())
        ? ''
        : 'Неверный формат номера телефона',
    '[name="agree"]': input => input.checked
        ? ''
        : 'Необходимо согласие',
}
```

Функция получает элемент поля и должна вернуть:
- `''` (пустую строку) — если поле валидно
- строку с описанием ошибки — если нет

Под капотом валидатор патчит `checkValidity()` и `reportValidity()` у поля, интегрируясь в стандартный механизм браузерной валидации. При сабмите сначала вызываются кастомные валидаторы, затем — `form.reportValidity()`.

---

## Примеры

### Базовая отправка с обработкой ответа

```js
document.querySelectorAll('st-app[app="form"]').forEach(form => {
    form.configure({
        form: {
            before_send() {
                // добавляем csrf-токен перед отправкой
                form.appendField('sessid', BX.bitrix_sessid());
            },
            complete(e) {
                const { data, request } = e.detail;

                let messages = ['Форма успешно отправлена!'];
                const success = request.status >= 200 && request.status < 300;

                if (success) {
                    form.reset();

                    if (data) {
                        if (data.message)
                            messages = Array.isArray(data.message)
                                ? data.message
                                : [data.message];

                        form.fill(data.data || {});
                    }
                } else {
                    console.error('Form submission failed', {
                        status: request.status,
                        status_text: request.statusText,
                        response: request.responseText,
                    });
                    messages = ['Произошла ошибка. Попробуйте позже.'];
                }

                success_modal.show(messages);
            },
        },
    });
});
```

---

### Маска телефона + валидация

```js
document.querySelectorAll('st-app[app="form"]').forEach(form => {
    form.configure({
        setup() {
            new Mask({
                target: form.querySelectorAll('[type="phone"], [type="tel"]'),
                mask: [
                    '{0=>+421} 000 000 000',
                    '+421 000 000 000',
                ],
            });
        },
        validate: {
            '[type="phone"], [type="tel"]': input =>
                /^\+421 \d{3} \d{3} \d{3}$/.test(input.value.trim())
                    ? ''
                    : 'Неверный формат номера телефона',
        },
        field: {
            invalid(e) {
                e.detail.field.style.borderColor = 'red';
            },
            input(e) {
                e.detail.field.style.borderColor = '';
            },
        },
    });
});
```

Подсветка снимается в `field.input`: маска шлёт `input` после каждой своей правки, и там же
`form` сбрасывает `setCustomValidity('')` у полей с валидатором.

> [!tip] Показываете ошибки в `form:invalid` — снимайте их там же
> Если ошибки выводятся своим кодом по `e.detail.errors`, при повторной отправке очищайте
> состояние у полей, **которых нет** в `errors`: поле могли исправить, не вызвав `field:input`
> (автозаполнение, `fill()`, `Mask.set()`). Иначе ошибка на уже валидном поле «залипнет».
>
> ```js
> form: {
>     invalid(e) {
>         e.preventDefault();
>         form.fields().forEach(field => {
>             const message = e.detail.errors[field.name];
>             field.closest('.field')?.classList.toggle('is-invalid', !!message);
>         });
>     },
> },
> ```

---

### Звёздный рейтинг

Обработка кастомного UI-элемента с привязкой к скрытому полю и сбросом при `form:reset`.

```js
document.querySelectorAll('st-app[app="form"]').forEach(appEl => {
    let starsAbort = null;

    appEl.addEventListener('rendered', () => {
        const container = appEl.querySelector('.review-form__stars');
        if (!container) return;

        if (starsAbort) starsAbort.abort();
        starsAbort = new AbortController();
        const { signal } = starsAbort;

        const stars = Array.from(container.querySelectorAll('.review-form__star'));
        const input = appEl.querySelector('[name="rating"]');
        let current = 0;

        function highlight(upTo) {
            stars.forEach((s, i) => s.classList.toggle('is-active', i < upTo));
        }

        stars.forEach((star, idx) => {
            star.addEventListener('mouseenter', () => highlight(idx + 1), { signal });
            star.addEventListener('click', () => {
                current = idx + 1;
                if (input) input.value = current;
                highlight(current);
            }, { signal });
        });

        container.addEventListener('mouseleave', () => highlight(current), { signal });

        // сброс звёзд при form.reset()
        appEl.addEventListener('form:reset', () => {
            current = 0;
            if (input) input.value = 0;
            highlight(0);
        }, { signal });
    });
});
```

> `AbortController` используется для снятия всех слушателей при повторном рендеринге (например, при смене шаблона).

---

### Программное управление формой

```js
const form = document.querySelector('st-app[app="form"]');

// заполнить форму данными (например, при редактировании)
form.fill({
    name: 'Иван Иванов',
    email: 'ivan@example.com',
    agree: true,
    role: 'admin',             // radio
    interests: ['js', 'css'], // checkbox-группа или multiple select
});

// добавить скрытое поле
form.appendField('user_id', 42);

// убрать поле, которое не нужно в этом контексте
form.removeField('promo_code');

// сбросить только одно поле
form.resetField('phone');

// программный сброс всей формы
form.reset();
```
