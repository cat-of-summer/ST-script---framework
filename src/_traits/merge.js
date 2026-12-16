// Глубокое слияние конфигов. Одна реализация на весь пакет: clone() модулей, App.extend и
// публичный deepMerge (модуль merge, Core.deepMerge) — шаблонам для слияния дефолтов, JSON-опций
// и параметров кода.

// Обычный объект: литерал { … } или Object.create(null). Массивы, элементы DOM, экземпляры
// классов, Map, Date, функции сюда не относятся — их слияние заменяет целиком.
export const plain = value => {
    if (value === null || typeof value != 'object') return false;
    let proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
};

// Два обработчика одного события — по очереди, сначала ранний; this и аргументы общие.
// Результат — от позднего, как если бы ранний был заменён.
export const chain = (first, second) => {
    if (typeof first != 'function' || typeof second != 'function') return second;
    return function (...args) {
        first.apply(this, args);
        return second.apply(this, args);
    };
};

// Правила:
// - обычные объекты сливаются по ключам на любой глубине (breakpoints, limits, formats, groups);
// - массивы и всё остальное заменяются целиком, значение берётся как есть (по ссылке);
// - undefined не перебивает прежнее значение: { duration: undefined } ничего не меняет;
// - функции под ключом `on` (на любой глубине, как в Swiper: on: { init() {} }) не заменяют
//   друг друга, а вызываются по очереди через chain; прочие функции (хуки before_*, on_*,
//   handle_exception — их возврат значим) заменяются;
// - геттеры переносятся геттерами, не вычисляются; свойства-данные результата записываемые;
// - источники не меняются, обычные объекты в результате — новые; не объект и массив среди
//   источников (null, undefined) пропускаются; ключи __proto__, constructor и prototype
//   пропускаются: JSON из разметки не подменит прототип результата.
export const deepMerge = (...sources) => sources.reduce((result, source) => into(result, source, false), {});

const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);

const into = (target, source, handlers) => {
    if (source === null || typeof source != 'object' || Array.isArray(source)) return target;

    for (let [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(source))) {
        if (UNSAFE.has(key)) continue;

        let data = 'value' in descriptor, value = descriptor.value;
        if (data && value === undefined) continue;

        // Прежнее значение — только своё свойство-данные: геттер не вычисляется, а унаследованное
        // от Object.prototype (toString) прежним значением не считается.
        let before = Object.getOwnPropertyDescriptor(target, key),
            current = before && 'value' in before ? before.value : undefined;

        if (data && plain(value))
            descriptor.value = into(into({}, plain(current) ? current : {}, false), value, key === 'on');
        else if (data && handlers)
            descriptor.value = chain(current, value);

        Object.defineProperty(target, key, { ...descriptor, ...(data && { writable: true }), configurable: true });
    }
    return target;
};
