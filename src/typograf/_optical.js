// Оптическое выравнивание Typograf: где на самом деле начинается краска буквы.
//
// У каждой буквы внутри её места есть пустые поля (side bearing). Поле задано в долях кегля, поэтому
// у «Н» в заголовке 56px это 5px, а в подписи 14px - 1px: строки стоят по одной границе, а видимые
// края букв расходятся. Здесь поля измеряются, а сдвигает блок index.js.
//
// Все величины - в долях кегля (em) буквы.

// Замер на крупном кегле: на мелком хинтинг и округление съедают точность
const SIZE = 200;

// rules.hanging: true - эти знаки; строка - свой набор
const QUOTES = '«„“"\'‘‹';

const cache = new Map();
let context;

const canvas = () => document.createElement('canvas').getContext('2d', { willReadFrequently: true });

// Дозагрузился шрифт: прежние замеры могли быть по запасному
export const forget = () => cache.clear();

// Края краски на холсте: крайние непустые столбцы, их непрозрачность даёт долю пикселя.
// measureText для этого не годится: Chrome расширяет рамку контура, WebKit включает в неё поля буквы
function scan(text, width, setup) {
    let pad = SIZE / 2, context = canvas();
    context.canvas.width = Math.ceil(width) + pad * 2;
    context.canvas.height = SIZE * 2;
    setup(context);
    context.fillText(text, pad, SIZE * 1.4);

    let { data, width: columns } = context.getImageData(0, 0, context.canvas.width, context.canvas.height);
    let solid = new Uint8Array(columns);
    for (let i = 3; i < data.length; i += 4) {
        let x = (i >> 2) % columns;
        if (data[i] > solid[x]) solid[x] = data[i];
    }
    let filled = [...solid.keys()].filter(x => solid[x] > 8);
    if (!filled.length) return [0, width];

    let from = filled[0], to = filled.at(-1);
    // краска до края холста: браузер подменил пиксели (защита от отпечатков), полям верить нельзя
    if (!from || to == columns - 1) return [0, width];
    return [from + 1 - solid[from] / 255 - pad, to + solid[to] / 255 - pad];
}

// Поля строки text, нарисованной стилем style: start - слева, end - справа; width - её место целиком
export function ink(text, style) {
    let caps = style.fontVariantCaps || 'normal';
    let font = `${style.fontStyle} ${style.fontWeight} ${SIZE}px ${style.fontFamily}`;
    let key = `${font}|${caps}|${text}`;
    if (cache.has(key)) return cache.get(key);

    let setup = context => {
        context.font = font;
        context.textAlign = 'left';
        if ('fontVariantCaps' in context) context.fontVariantCaps = caps;
    };
    setup(context ??= canvas());
    let { width } = context.measureText(text);
    let [from, to] = scan(text, width, setup);

    let result = { start: from / SIZE, end: (width - to) / SIZE, width: width / SIZE };
    cache.set(key, result);
    return result;
}

// Текст, каким его рисует text-transform
export const cased = (text, { textTransform: mode }) =>
    mode == 'uppercase' || mode == 'capitalize' ? text.toUpperCase() : mode == 'lowercase' ? text.toLowerCase() : text;

// Крайний знак вместе с диакритикой: «Й» из двух кодов - одна буква
export const first = text => text.match(/^\P{M}\p{M}*/u)?.[0] ?? '';
export const last = text => text.match(/\P{M}\p{M}*$/u)?.[0] ?? '';

// Висячая пунктуация в начале текста вместе с пробелами после неё: «— Да» с набором '—' даёт '— '
export function hanging(text, set) {
    if (!set) return '';
    let marks = set === true ? QUOTES : String(set);
    let n = 0;
    while (n < text.length && marks.includes(text[n])) n++;
    while (n && n < text.length && /\s/.test(text[n])) n++;
    return text.slice(0, n);
}
