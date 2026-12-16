# hasInstanceSymbol.js

## Описание

Внутренний разделяемый модуль («трейт»). Папка `_traits/` имеет префикс `_`, поэтому сборщик не делает из неё отдельный бандл — содержимое инлайнится в каждый модуль, который его импортирует (см. `scripts/build.mjs`). Классы импортируют только нужные им функции:

```js
import { element, find, own } from '../_traits/hasInstanceSymbol.js';
```

Модуль решает три задачи:

1. **Разрешение элементов** — превратить `Element` / CSS-селектор / коллекцию в узел (`element`) или массив узлов (`elements`), с которым работает класс.
2. **Реестр экземпляров** — пометить DOM-элемент приватным `Symbol`, ссылающимся на владеющий им экземпляр, и затем найти этот экземпляр по элементу.
3. **Публикация API на элементе** (`expose`) — повесить методы владельца прямо на узел, чтобы с ним можно было работать, не доставая экземпляр.

`instance` - `Symbol` уровня модуля. Сборщик вшивает трейт в каждый бандл, поэтому в `dist/` у каждого класса свой реестр: `Mask.find(input)` и `Validator.find(input)` на одном поле находят каждый своё. При сборке из исходников (`src/index.js`) трейт один и реестр общий: на элементе лежит последний владелец. Поэтому `ready` проверяет класс экземпляра.

## Экспорты

| Экспорт | Сигнатура | Описание |
|---|---|---|
| `element` | `(param) => Element \| undefined` | `Element` возвращается как есть; селектор разрешается через `querySelector`. При ошибке/промахе — `undefined`. |
| `elements` | `(param) => Element[]` | Множество существующих элементов: `Element`, `NodeList`, `HTMLCollection`, массив (рекурсивно) или селектор → массив. Без побочных эффектов: `null`/промах/ошибка → `[]`. |
| `find` | `(param) => instance \| undefined` | Возвращает экземпляр, которому принадлежит элемент (или селектор), если он был помечен через `own`. |
| `own` | `(el, inst) => el` | Помечает `el` владельцем `inst` и возвращает `el` (можно вызывать по цепочке). Разрешает ожидания `ready`, подходящие под элемент и класс `inst`. `own(el, undefined)` снимает метку. |
| `ready` | `(param, type, { signal }?) => Promise<instance>` | Экземпляр класса `type` на элементе: сразу, если элемент уже взят, иначе - при `own` подходящего элемента. `param` - элемент или селектор; селектор сверяется с каждым взятым элементом. `signal` снимает ожидание (`AbortError`), неверный селектор - `SyntaxError`, другой тип - `TypeError`. Модули публикуют его как `static ready = (target, options) => ready(target, Класс, options)`. |
| `expose` | `(el, api) => el` | Публикует методы владельца на самом элементе. Свойства неперечислимые (не попадают в `Object.keys` / `JSON.stringify`) и перезаписываемые. Занятое имя — нативное (`value`, `form`) или опубликованное другим владельцем — не затирается: `console.warn` и пропуск. |

## Использование

Регистрация и обратный поиск (`Modal`, `Uploader`):

```js
import { find, own, ready } from '../_traits/hasInstanceSymbol.js';

class Modal {
    static find = find;            // публичный Modal.find(...)
    static ready = (target, options) => ready(target, Modal, options);   // await Modal.ready(...)

    constructor() {
        this.modal = own(document.createElement('modal'), this);
        // ...
    }
}

// Где-нибудь в обработчике:
const modal = Modal.find(e.target.closest('modal'));
```

Только разрешение элементов, без владения:

```js
import { element } from '../_traits/hasInstanceSymbol.js';
const root = element(entity);          // Element | undefined

import { elements } from '../_traits/hasInstanceSymbol.js';
elements(params.target).forEach(node => { /* ... */ });
```
