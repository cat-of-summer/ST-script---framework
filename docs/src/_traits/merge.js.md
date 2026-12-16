# merge.js

## Описание

Внутренний разделяемый модуль: глубокое слияние конфигов. Одна реализация на весь пакет. Сборщик вшивает её в бандлы, которые её импортируют: `clone()` у Toggle, Modal, Select, Mask, Observer, Shape, Typograf, Validator, Route; `App.extend` (обработчики `events`). Loader берёт её через `Core.deepMerge`. Снаружи она доступна модулем [`merge`](../merge/index.js.md) (`@cat-of-summer/st-script/merge`, CDN - глобальная `deepMerge`), а также как [`Core.deepMerge`](../core/index.js.md#coredeepmergeconfigs) (и прежнее имя `Core.merge`) и именованный экспорт `deepMerge` модуля `core`.

## Экспорты

| Экспорт | Сигнатура | Описание |
|---|---|---|
| `deepMerge` | `(...configs) => object` | Слияние слева направо в новый объект. Правила - в документации [`Core.deepMerge`](../core/index.js.md#coredeepmergeconfigs) |
| `chain` | `(first, second) => function` | Два обработчика в один: по очереди, сначала `first`, `this` и аргументы общие. Результат - от `second`. Если одна из сторон не функция, возвращает `second` |
| `plain` | `(value) => boolean` | Обычный объект: литерал или `Object.create(null)`. Массивы, элементы, экземпляры классов, `Map`, `Date` - нет |
