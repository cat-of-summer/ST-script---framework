# ST-script

Standalone JavaScript classes / components, authored as ES modules and shipped in
two flavours per module:

- **ESM** (`*.esm.min.js`) — for `import` (npm bundlers, `<script type="module">`). A module that
  uses another one imports its ESM file instead of inlining it (`app/datepicker` → `../mask.esm.min.js`,
  `app/form` → `../core.esm.min.js`), so a project that imports both bundles each class once and
  `Mask.find()` sees the masks set by the datepicker.
- **IIFE / global** (`*.min.js`) — for a plain CDN `<script defer>` (exposes a
  global named after the module). Self-contained: imported modules are inlined.

## Что в пакете

Прежде чем писать свой компонент, проверьте таблицу: вкладки, аккордеон, маска телефона, окно с
результатом уже есть. Ссылка в первом столбце ведёт на документацию модуля.

| Модуль (глобал) | Что делает | Когда брать |
|---|---|---|
| [`toggle`](docs/src/toggle/index.js.md) (`Toggle`) | Переключает `state` у кнопки и её панелей; группы, клавиатура, якорь в URL, индикатор | **Вкладки, аккордеон**, спойлер, "показать ещё", переключатель, hover-меню. Рецепты - [вкладки](docs/src/toggle/index.js.md#рецепт-вкладки), [аккордеон](docs/src/toggle/index.js.md#рецепт-аккордеон) |
| [`modal`](docs/src/modal/index.js.md) (`Modal`) | Окно поверх страницы: оверлей, фокус, Esc, `open()` с результатом | Попап, подтверждение, форма в окне, уведомление без блокировки |
| [`select`](docs/src/select/index.js.md) (`Select`) | Своя разметка поверх нативного `<select>` | Выпадающий список в стиле макета, в том числе `multiple` |
| [`mask`](docs/src/mask/index.js.md) (`Mask`) | Маска ввода с группами и проверкой полноты | Телефон, дата, карта, IBAN, любые шаблоны полей |
| [`validator`](docs/src/validator/index.js.md) (`Validator`) | Проверка поля: `[state]`, `setCustomValidity`, свои правила | Ошибки полей формы без своей логики |
| [`uploader`](docs/src/uploader/index.js.md) (`Uploader`) | Зона перетаскивания, список файлов, лимиты | Загрузка файлов в форме |
| [`app`](docs/src/app/index.js.md) (`App`, `<st-app>`) | Реактивный Web Component: `{{ }}`, `#if`, `#for`, события | Интерактивный блок с данными: калькулятор, фильтр, корзина |
| [`app/form`](docs/src/app/form/index.js.md) (`Form`) | Конфиг формы для `App.create`: отправка, валидация, ответы | AJAX-форма |
| [`app/datepicker`](docs/src/app/datepicker/index.js.md) (`Datepicker`) | Конфиг календаря для `App.create`: поле `ДД.ММ.ГГГГ`, диапазон, `min`/`max` | Выбор даты или периода |
| [`loader`](docs/src/loader/index.js.md) (`Loader`) | Подгрузка списка через `Core.fetch` | "Показать ещё", фильтр и сортировка карточек |
| [`route`](docs/src/route/index.js.md) (`Route`) | Реакции на URL, режим SPA (`history` / `hash`) | Код под конкретные адреса, переходы без перезагрузки |
| [`observer`](docs/src/observer/index.js.md) (`Observer`) | `[state]` и `--progress` при прокрутке, stagger | Анимации появления и прогресс прокрутки |
| [`typograf`](docs/src/typograf/index.js.md) (`Typograf`) | Неразрывные пробелы: предлоги, числа, последнее слово. Оптическое выравнивание по контуру буквы | Тексты из CMS и макета без висячих предлогов |
| [`shape`](docs/src/shape/index.js.md) (`Shape`) | Фигуры по путям из Figma: углы сохраняют размер, стороны тянутся | Карточки и кнопки нестандартной формы |
| [`glass`](docs/src/glass/index.js.md) (`Glass`) | Жидкое стекло по форме элемента: `border-radius`, `clip-path`, фигура Shape. Вне экрана выключается | Стеклянные карточки, кнопки, шапка, фон окна |
| [`cookie`](docs/src/cookie/index.js.md) (`Cookie`) | Чтение и запись cookie, JSON для не-строк | Согласие на cookie, мелкие настройки посетителя |
| [`merge`](docs/src/core/index.js.md#coredeepmergeconfigs) (`deepMerge`) | `deepMerge(...configs)`: объекты вглубь, массивы целиком, обработчики `on` по очереди, `undefined` не перебивает | Собрать параметры из дефолтов, JSON в разметке и кода - для модулей пакета и сторонних библиотек (Swiper). `import { deepMerge } from '@cat-of-summer/st-script/merge'` |
| [`core`](docs/src/core/index.js.md) (`Core`) | `deepMerge`, `fetch`, `copy`, `download`, `plural`, `escape`, `uuid` | AJAX и мелкие утилиты; `Core.deepMerge` и `Core.merge` - то же, что модуль `merge` |
| `st_button_widget`, `st_links_widget` | Плавающая кнопка и плавающий блок иконок-ссылок с условием появления | Кнопка "наверх", ссылки на мессенджеры и соцсети |

**Общее для модулей с элементами.** `X.find(el)` - экземпляр, который уже взял элемент;
`await X.ready(el | селектор)` - дождаться, пока его возьмут (например, обёртка шаблона создаст
компонент позже); `refresh()` и `destroy()` - для перерисованной разметки; `clone(params)` сливает
параметры глубоко, как `Core.deepMerge`. Подробности - [docs/README.md](docs/README.md).

Документация по каждому модулю — `docs/src/<module>/index.js.md`, например
[`docs/src/app/index.js.md`](docs/src/app/index.js.md): директивы шаблона, `watch()` (в том
числе `watch(() => выражение, cb)` для вычисляемого состояния), `nextTick()`, передача данных
через `:attr`, вложенные компоненты и подводные камни.


## Development

```bash
npm install      # installs esbuild, builds dist/ via the prepare script
npm run build    # compile src/ → dist/*.min.js (ESM + IIFE)
node scripts/build.mjs --watch   # rebuild on change
```

Source layout — **every `src/**/index.js` is a bundle**; its folder path becomes
the output name:

```
src/
  index.js                 # aggregate barrel (source only, not built into dist/)
  modal/index.js           # → dist/modal.esm.min.js + dist/modal.min.js
  app/index.js             # → dist/app.{esm.min,min}.js
  app/form/index.js        # → dist/app/form.{esm.min,min}.js
  …
```

**Conventions** (`scripts/build.mjs` relies on these — no script edits to extend):

- A folder with an `index.js` is a *bundle*; drop `src/<name>/index.js` and it is
  built automatically into `dist/<name>.esm.min.js` (ESM) and `dist/<name>.min.js`
  (IIFE global, default export exposed as `window.<ClassName>`, e.g. `window.Modal`).
- A file or folder whose name starts with `_` is shared content (a partial),
  imported via `import` and never built on its own.

`dist/` is generated and git-ignored. It is built on `npm install` (`prepare`),
on `npm publish` (`prepack`), and in CI to attach release artifacts.

Every bundle ships with a source map (`*.min.js.map`, sources embedded). ESM builds
link it via `//# sourceMappingURL`, so DevTools pick it up automatically. IIFE builds
carry no link comment: they are often concatenated into a site-wide bundle, where a
relative link would 404 — attach the `.map` in DevTools by hand when debugging.
The unminified ESM sources are also published as
is: `import Modal from '@cat-of-summer/st-script/src/modal/index.js'`.

## A. Use via npm

Пакет опубликован в публичном npm, токен не нужен:

```bash
npm install @cat-of-summer/st-script
```

Модули импортируются по одному — подключается только нужное:

```js
import Modal from '@cat-of-summer/st-script/modal';
import Cookie from '@cat-of-summer/st-script/cookie';
import Typograf from '@cat-of-summer/st-script/typograf';

const modal = new Modal({ content: '#promo', overlay: true });
```

Общего barrel-входа в `dist/` нет. Весь набор разом доступен только из исходников:
`import { Modal, Cookie, App } from '@cat-of-summer/st-script/src/index.js'`.

Web Component регистрирует себя при импорте:

```js
import App from '@cat-of-summer/st-script/app';
import formConfig from '@cat-of-summer/st-script/app/form';
App.create(formConfig);   // теперь работает <st-app app="form">
```

## B. Use via CDN

```html
<script defer src="https://cdn.jsdelivr.net/npm/@cat-of-summer/st-script/dist/modal.min.js"></script>
<script defer src="https://cdn.jsdelivr.net/npm/@cat-of-summer/st-script/dist/app.min.js"></script>
```

## Releasing

Релиз запускается **тегом** `vX.Y.Z`, а не обычным пушем:

```bash
git tag v1.1.0
git push origin v1.1.0
```

Версия пакета берётся из тега при публикации. Поле `version` в `package.json` служебное и с
номером в npm не совпадает. Актуальная версия — `npm view @cat-of-summer/st-script version`.
Сборку и публикацию выполняет `.github/workflows/ci-cd.yml` (общий workflow из
`cat-of-summer/git_toolkit`).

## Tests

```bash
node tests/core.test.mjs      # и остальные tests/*.test.mjs без DOM
npm run build                 # браузерным тестам и tests/build.test.mjs нужен dist/
node tests/build.test.mjs     # ESM импортирует соседние модули, IIFE самодостаточна
node tests/browser.test.mjs   # App, Modal, Uploader, Core, Cookie, Route, Glass — нужен Playwright с Chromium
```

Браузерные тесты удобно гонять в контейнере с Playwright, не ставя его на машину:

```bash
docker run --rm -v "$PWD:/repo" -e PLAYWRIGHT_FROM=/path/to/node_modules/     --entrypoint node <playwright-image> /repo/tests/browser.test.mjs
```

`PLAYWRIGHT_FROM` — каталог, из которого резолвится пакет `playwright`, если он стоит не в этом
репозитории.

При выпуске тега все тесты гоняет CI: команда лежит в переменной `CI_COMMAND` окружения `main`.
Провал в Chromium останавливает публикацию, провал в Firefox и WebKit остаётся предупреждением.

## Examples

See `examples/` for runnable HTML pages. `examples/cdn-demo.html` exercises both
the ESM and the IIFE/global builds from `dist/`.
