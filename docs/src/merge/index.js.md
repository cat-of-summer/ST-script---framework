# index.js

## Описание

Модуль `merge` - функция [`deepMerge`](../core/index.js.md#coredeepmergeconfigs) отдельным бандлом: без `Core` и без DOM. Для шаблонов и проектов, которым нужно собрать параметры компонента из нескольких источников (дефолты, JSON из `data-*`, код страницы), не подключая весь `Core`.

```js
// ESM / npm: именованный экспорт или экспорт по умолчанию - одна функция
import { deepMerge } from '@cat-of-summer/st-script/merge';
```

```html
<!-- CDN / IIFE: объявляет глобальную функцию deepMerge -->
<script defer src="https://cdn.jsdelivr.net/npm/@cat-of-summer/st-script/dist/merge.min.js"></script>
```

Сигнатура: `deepMerge(...configs: object[]) => object`. Правила слияния - в документации [`Core.deepMerge`](../core/index.js.md#coredeepmergeconfigs), реализация - [`_traits/merge.js`](../_traits/merge.js.md).
