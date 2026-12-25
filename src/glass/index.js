import { disown, elements, find, own, ready } from '../_traits/hasInstanceSymbol.js';
import { deepMerge } from '../_traits/merge.js';
import { pick } from '../shape/_engine.js';
import { length, map_pixels, move_path, parse_clip, radii_of, rect_path, signed_distance, split } from './_engine.js';

// Метка «стекло посчитано»: CSS держит запасной фон, пока её нет.
const READY = 'data-glass-ready';
const CALLBACKS = ['before_init', 'on_init', 'on_draw', 'on_show', 'on_hide'];

const NUMBERS = ['depth', 'shift_x', 'shift_y', 'shift_bezel', 'bezel', 'curve', 'aberration', 'blur', 'tint', 'saturation', 'brightness', 'edge', 'edge_width', 'light'];
const SETTINGS = [...NUMBERS, 'edges', 'refract', 'shape'];

// SVG-фильтр в backdrop-filter умеет только Chromium. CSS.supports() отвечает «да» и там, где фильтр не работает.
const BENDS = /Chrom(e|ium)\//.test(globalThis.navigator?.userAgent ?? '');

// Одно имя свойства: в Chromium -webkit-backdrop-filter — алиас, запись в оба портит сохранённое значение.
const BACKDROP = globalThis.CSS?.supports('backdrop-filter', 'none') ? 'backdrop-filter' : '-webkit-backdrop-filter';

// Карта фигур вдвое мельче экрана: изгиб плавный, а от её размера прямо зависит частота кадров.
const GRAIN = 2;
// Поля вокруг карты на время расчёта, ячейки: без них кромка вплотную к краю не считается кромкой.
const MARGIN = 4;
// Запас до края экрана, px: замер должен начаться раньше, чем линза за него выйдет.
const NEAR = 16;
// Пока форма меняется каждый кадр, прежняя карта тянется под неё, а новая считается не чаще, мс.
const SETTLE = 120;
// Столько кадров стекло у края экрана стоит на месте — дальше его место проверяется раз в IDLE мс.
const STILL = 30;
const IDLE = 100;

const CORNERS = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'];
// Свойства самого элемента, от которых зависит форма стекла или то, на чём лежит фильтр.
const SHAPING = /clip|radius|mask|opacity|filter|blend|border|width|height|padding/i;
// Свойства, которые отрезают backdrop-filter потомков от фона страницы.
const ROOTS = /opacity|filter|clip-path|mask|mix-blend-mode/;

const PREFIX = `glass-${Math.random().toString(36).slice(2, 7)}`;
let count = 0;

const set = (el, attributes) => { for (let [key, value] of Object.entries(attributes)) el.setAttribute(key, value); };

// Готовые карты по своим настройкам: у одинаковых стёкол карта одна.
const maps = new Map();
const KEEP = 80;

const map_of = (key, options) => {
    let map = maps.get(key) ?? draw_map(options);
    maps.delete(key);
    maps.set(key, map);
    if (maps.size > KEEP) maps.delete(maps.keys().next().value);
    return map;
};

// width, height — бокс стекла, pad — запас вокруг него, contour — { d, rule }.
const draw_map = options => {
    let { width, height, pad, contour, flat } = options;
    let grain = flat ? 1 : GRAIN, margin = flat ? 0 : MARGIN;
    let full = [width + pad.left + pad.right, height + pad.top + pad.bottom];
    let w = flat ? 1 : Math.ceil(full[0] / grain), h = Math.ceil(full[1] / grain);
    let cols = w + margin * 2, rows = h + margin * 2;
    let canvas = document.createElement('canvas');
    let ctx = canvas.getContext('2d', { willReadFrequently: true });
    let distance;

    if (flat)
        distance = Float32Array.from({ length: h }, (_, y) => Math.min(y + 0.5 - pad.top, height + pad.top - y - 0.5));
    else {
        canvas.width = cols;
        canvas.height = rows;
        ctx.translate(margin, margin);
        ctx.scale(w / full[0], h / full[1]);
        ctx.translate(pad.left, pad.top);
        // Кромка — и край бокса тоже: контур, который за него выходит, там и обрезан.
        ctx.beginPath();
        ctx.rect(0, 0, width, height);
        ctx.clip();
        ctx.fill(new Path2D(contour.d), contour.rule);
        distance = signed_distance(ctx.getImageData(0, 0, cols, rows).data, cols, rows);
    }

    canvas.width = w;
    canvas.height = h;
    ctx.putImageData(new ImageData(map_pixels(distance, cols, rows, { ...options, margin, grain }), w, h), 0, 0);
    return canvas.toDataURL();
};

// Контур маской: медленнее clip-path, зато работает и под предком со скруглением и overflow.
const mask_image = ({ d, rule }, width, height) =>
    `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><path fill-rule="${rule}" d="${d}"/></svg>`)}")`;

// Есть ли выше overflow вместе с border-radius: под таким Chromium теряет clip-path у backdrop-filter.
const is_fenced = el => {
    for (; el; el = el.parentElement) {
        let { overflow, borderRadius } = getComputedStyle(el);
        if (overflow != 'visible' && /[1-9]/.test(borderRadius)) return true;
    }
    return false;
};

// <clipPath> по ссылке → контур. Повёрнутая фигура берётся точками вдоль контура.
const clip_reference = (id, width, height) => {
    let clip = document.getElementById(id);
    if (!clip?.clipPathUnits) return null;
    let k = clip.clipPathUnits.baseVal == 2 ? [width, height] : [1, 1];
    let outer = clip.transform?.baseVal.consolidate()?.matrix, d = '', rule = 'nonzero';

    for (let node of clip.children) {
        if (!node.getTotalLength) continue;
        let own = node.transform.baseVal.consolidate()?.matrix;
        let m = outer && own ? outer.multiply(own) : outer ?? own ?? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
        let get = name => node[name]?.baseVal.value ?? 0, path = '';
        switch (node.localName) {
            case 'path': path = node.getAttribute('d') ?? ''; break;
            case 'polygon': case 'polyline': path = node.points.numberOfItems ? `M${node.getAttribute('points')}Z` : ''; break;
            case 'rect': path = rect_path(get('width') * 1e3, get('height') * 1e3, Array(4).fill([(get('rx') || get('ry')) * 1e3, (get('ry') || get('rx')) * 1e3]), get('x') * 1e3, get('y') * 1e3); break;
        }
        if (getComputedStyle(node).clipRule == 'evenodd') rule = 'evenodd';
        if (!path || m.b || m.c) {
            let total = node.getTotalLength();
            path = total ? 'M' + Array.from({ length: 240 }, (_, i) => {
                let { x, y } = node.getPointAtLength(total * i / 240);
                return `${(m.a * x + m.c * y + m.e) * k[0]} ${(m.b * x + m.d * y + m.f) * k[1]}`;
            }).join('L') + 'Z' : '';
        } else {
            // rect собран в тысячных долях: в objectBoundingBox весь бокс — единица.
            let unit = node.localName == 'rect' ? 1e-3 : 1;
            path = move_path(path, m.a * k[0] * unit, m.d * k[1] * unit, m.e * k[0], m.f * k[1]);
        }
        d += path;
    }
    return d ? { d, rule } : null;
};

const LAYER = `<div></div><div></div><svg><filter x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
<feImage preserveAspectRatio="none" result="map"/>${
    // Для каждого цветового канала сдвиг чуть свой — отсюда кайма на изгибе.
    [['r', '1 0 0 0 0 0 0 0 0 0 0 0 0 0 0'], ['g', '0 0 0 0 0 0 1 0 0 0 0 0 0 0 0'], ['b', '0 0 0 0 0 0 0 0 0 0 0 0 1 0 0']].map(([name, matrix]) =>
        `<feDisplacementMap in="SourceGraphic" in2="map" scale="0" xChannelSelector="R" yChannelSelector="G"/><feColorMatrix type="matrix" values="${matrix} 0 0 0 1 0" result="${name}"/>`).join('')
}<feBlend in="r" in2="g" mode="screen" result="rg"/><feBlend in="rg" in2="b" mode="screen" result="bent"/>
<feColorMatrix in="map" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0" result="mask"/>
<feComposite in="bent" in2="mask" operator="in" result="rim"/><feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="rim"/></feMerge>
</filter></svg><svg><linearGradient gradientUnits="userSpaceOnUse"><stop offset=".6" stop-color="#fff"/><stop offset=".92" stop-color="#fff" stop-opacity="0"/></linearGradient><path fill="none"/></svg>`;

const FILL = 'position:absolute;inset:0;border-radius:inherit;pointer-events:none;';
const rgb = (name, k = 1) => `rgb(255 255 255 / calc(var(--glass-${name}, 0) * ${k}))`;

// Жидкое стекло: элемент преломляет всё, что лежит под ним на странице, точно по своей форме.
// Форма берётся из вычисленных стилей: border-radius, clip-path (в том числе от Shape). Внутрь элемента первым
// ребёнком кладётся слой .glass-layer: линза, тонировка, грани. Если элемент сам обрезан (clip-path, mask,
// opacity, filter), слой внутри него фона страницы не видит, и фильтр ставится на сам элемент.
// Вне экрана фильтр снят и ничего не считается.
export default class Glass {

    static #CONFIG = ['target'];

    #params = {};
    #methods = {};
    #items = new Map();
    #pending = new Set();
    #moving = new Set();
    #frame = 0;
    #abort = new AbortController();
    #ro = new ResizeObserver(entries => this.#schedule(entries.map(e => e.target)));
    #mo = new MutationObserver(records => this.#schedule(records.map(r => r.target)));
    // Видимость: IntersectionObserver учитывает и край экрана, и обрезку предками, и display: none.
    // Запас — чтобы стекло было готово к моменту, когда его докрутят.
    #io = new IntersectionObserver(entries => {
        for (let { target, isIntersecting } of entries) this.#toggle(target, isIntersecting);
    }, { rootMargin: '200px', scrollMargin: '200px' });

    static find = find;

    // Дождаться экземпляра на элементе: Promise, который разрешится, когда Glass возьмёт элемент.
    static ready = (target, options) => ready(target, Glass, options);

    get params() { return this.#params; }

    get elements() { return [...this.#items.keys()]; }

    clone(params) {
        // Параметры исходного экземпляра, поверх — переданные: обычные объекты сливаются вглубь,
        // массивы, элементы и хуки заменяются, undefined не перебивает (см. _traits/merge.js).
        // Шкала breakpoints — одно значение: переданная заменяет шкалу исходного целиком.
        let merged = deepMerge(this.#params, this.#methods, params, { parent: this });
        if (params?.breakpoints !== undefined) merged.breakpoints = params.breakpoints;
        return new Glass(merged);
    }

    constructor(params) {
        params = {
            target: '[glass]',
            attribute: 'glass',
            // Сдвиг фона у кромки, px: плюс — втягивает внутрь, минус — берёт фон снаружи.
            depth: 22,
            // Добавка к сдвигу в одну сторону, px, и ширина, на которой она сходит (0 — как bezel).
            shift_x: 0,
            shift_y: 0,
            shift_bezel: 0,
            // Ширина изогнутой кромки, px, и крутизна изгиба: 1 — ровный скос, 4 — только у самого края.
            bezel: 16,
            curve: 2.2,
            // Цветная кайма: расхождение каналов, 0 — нет.
            aberration: 0.12,
            blur: 1.5,
            // Белая тонировка, 0–1.
            tint: 0.12,
            saturation: 1.3,
            brightness: 1.03,
            // Светлые грани: яркость 0–1, толщина линии по контуру, px, и откуда свет, градусы (null — ровные).
            edge: 0.75,
            edge_width: 1,
            light: null,
            // all — гнутся все кромки, y — только верх и низ (полоса во всю ширину).
            edges: 'all',
            // false — только размытие с тонировкой: на большой площади дешевле.
            refract: true,
            // Свой контур вместо формы элемента: "ширина высота | путь" или значение clip-path.
            shape: null,
            // Шкала st-style: свой контур для брейкпоинта — атрибут glass-shape-<ключ>.
            breakpoints: { xs: 360, sm: 576, md: 768, lp: 1024, lg: 1280, dt: 1536, xl: 1920 },
            ...Object.fromEntries(CALLBACKS.map(k => [k, () => {}])),
            ...params
        };

        for (let [key, value] of Object.entries(params))
            if (typeof value == 'function' && !Glass.#CONFIG.includes(key)) {
                this[key] = value.bind(this);
                this.#methods[key] = value;
            } else
                this.#params[key] = value;

        this.before_init(this.#params);

        let signal = this.#abort.signal, options = { signal, capture: true, passive: true };
        for (let min of Object.values(this.#params.breakpoints))
            matchMedia(`(min-width: ${min}px)`).addEventListener('change', () => this.#schedule(this.elements), { signal });

        // Форма, которую ведёт переход или анимация самого элемента, пересчитывается покадрово.
        for (let name of ['transitionrun', 'animationstart'])
            document.addEventListener(name, ({ target }) => {
                if (!this.#items.has(target)) return;
                this.#moving.add(target);
                this.#schedule([target]);
            }, options);
        // Прокрутка будит стёкла, которые стояли у края экрана.
        document.addEventListener('scroll', () => {
            for (let [el, item] of this.#items) if (item.idle) this.#follow(el);
        }, options);

        for (let el of elements(this.#params.target)) this.#bind(el);

        this.on_init(this.#params);
    }

    #names() {
        let name = key => `${this.#params.attribute}-${key.replaceAll('_', '-')}`;
        return [...SETTINGS.map(name), ...Object.keys(this.#params.breakpoints).map(bp => name(`shape-${bp}`))];
    }

    #bind(el) {
        if (this.#items.has(el)) return;
        let owner = find(el);
        if (owner instanceof Glass && owner !== this) return;

        own(el, this);

        let layer = document.createElement('div');
        layer.className = 'glass-layer';
        layer.setAttribute('aria-hidden', 'true');
        layer.style.cssText = FILL + 'z-index:-1;';
        layer.innerHTML = LAYER;
        let [lens, edge, defs, rim] = layer.children;
        let id = `${PREFIX}-${++count}`, filter = defs.firstElementChild;
        filter.id = id;
        rim.firstElementChild.id = `${id}-rim`;
        lens.style.cssText = FILL + `background:linear-gradient(180deg,${rgb('tint', 1.4)},${rgb('tint', 0.7)} 50%,${rgb('tint', 1.2)}) no-repeat;`;
        edge.style.cssText = FILL + `box-shadow:inset 0 1px 0 ${rgb('edge', 0.8)},inset 0 -1px 0 ${rgb('edge')},inset 0 -6px 8px -6px ${rgb('edge')},0 4px 16px rgb(31 52 66 / 6%);`;
        defs.style.cssText = 'position:absolute;width:0;height:0;';
        rim.style.cssText = FILL + 'width:100%;height:100%;max-width:none;overflow:visible;';
        el.prepend(layer);

        let item = {
            id, layer, lens, edge, filter, rim, image: filter.querySelector('feImage'), path: rim.querySelector('path'),
            styles: {}, seen: false, near: false, idle: false, still: 0, frame: 0, timer: 0, bent: 0, wait: 0,
            key: '', drawn: '', hidden: { x: 0, y: 0 }, box: null, margin: '', edges: null, host: null, filled: '',
        };
        this.#items.set(el, item);

        let { position, isolation, [BACKDROP]: backdrop } = getComputedStyle(el);
        // Свой backdrop-filter элемента тоже отрезает слой от фона: фильтр стекла его заменит.
        item.frosted = !!backdrop && backdrop != 'none';
        if (position == 'static') this.#style(el, 'position', 'relative');
        if (isolation == 'auto') this.#style(el, 'isolation', 'isolate');

        this.#io.observe(el);
        this.#ro.observe(el, { box: 'border-box' });
        this.#mo.observe(el, { attributes: true, attributeFilter: ['style', 'class', ...this.#names()] });

        // Стекло на экране рисуется сразу, а не через кадр, когда ответит IntersectionObserver.
        let { top, bottom, width, height } = el.getBoundingClientRect();
        if (width && height && bottom > 0 && top < innerHeight) {
            this.#toggle(el, true);
            this.#pending.delete(el);
            this.#draw(el);
        }
    }

    // Стиль самого элемента: прежнее инлайновое значение запоминается и возвращается (value — null).
    #style(el, name, value) {
        let { styles } = this.#items.get(el);
        if (value == null) {
            if (!(name in styles)) return;
            el.style.setProperty(name, ...styles[name]);
            delete styles[name];
            return;
        }
        styles[name] ??= [el.style.getPropertyValue(name), el.style.getPropertyPriority(name)];
        if (el.style.getPropertyValue(name) != value) el.style.setProperty(name, value);
    }

    // Своя запись в style не должна будить собственный наблюдатель. Чужие записи из той же пачки
    // не теряются: их элементы уходят в очередь.
    #quiet(el, fn) {
        let foreign = this.#mo.takeRecords();
        fn();
        this.#mo.takeRecords();
        let rest = foreign.map(r => r.target).filter(target => target !== el);
        if (rest.length) this.#schedule(rest);
    }

    // Пересчёт пачкой в кадре. Стекло вне экрана пропускается: форма перечитывается, когда его увидят.
    #schedule(list) {
        for (let el of list) {
            let item = this.#items.get(el);
            if (!item) continue;
            if (item.seen) this.#pending.add(el);
        }
        if (!this.#pending.size) return;
        this.#frame ||= requestAnimationFrame(() => {
            this.#frame = 0;
            let batch = [...this.#pending];
            this.#pending.clear();
            for (let el of batch) this.#draw(el);
            for (let el of this.#moving) if (!this.#animated(el)) this.#moving.delete(el);
            if (this.#moving.size) this.#schedule(this.#moving);
        });
    }

    // Меняет ли форму идущая сейчас анимация самого элемента.
    #animated(el) {
        return this.#items.get(el)?.seen && el.getAnimations().some(a => a.playState == 'running'
            && SHAPING.test(a.transitionProperty ?? a.effect?.getKeyframes().flatMap(Object.keys).join() ?? ''));
    }

    #toggle(el, seen) {
        let item = this.#items.get(el);
        if (!item || item.seen == seen) return;
        item.seen = seen;
        if (seen) {
            // Анимация формы могла начаться, пока стекло не было видно.
            this.#moving.add(el);
            this.#schedule([el]);
            this.on_show(el);
            return;
        }
        this.#pending.delete(el);
        this.#moving.delete(el);
        this.#rest(item);
        this.#quiet(el, () => this.#backdrop(el, item, null));
        this.on_hide(el);
    }

    // Остановить всё, что идёт по кадрам и таймерам.
    #rest(item) {
        cancelAnimationFrame(item.frame);
        clearTimeout(item.timer);
        clearTimeout(item.wait);
        item.idle = false;
        item.frame = item.timer = item.wait = 0;
        item.edges?.disconnect();
        item.edges = null;
        item.margin = '';
        item.near = false;
    }

    // Настройки элемента: параметры экземпляра, поверх — его атрибуты.
    #read(el) {
        let { attribute, breakpoints } = this.#params, result = {};
        for (let key of SETTINGS) {
            let value = el.getAttribute(`${attribute}-${key.replaceAll('_', '-')}`);
            if (value == null) value = this.#params[key];
            else if (key == 'refract') value = value != 'false';
            else if (NUMBERS.includes(key)) value = value.trim() == '' || isNaN(value) ? this.#params[key] : +value;
            result[key] = value;
        }
        let variants = { base: result.shape };
        for (let bp of Object.keys(breakpoints)) variants[bp] = el.getAttribute(`${attribute}-shape-${bp}`);
        result.shape = pick(variants, breakpoints, innerWidth) || null;
        return result;
    }

    // Бокс и контур элемента в px этого бокса. self — фильтр ставится на сам элемент.
    #measure(el, settings) {
        let style = getComputedStyle(el), px = name => parseFloat(style[name]) || 0;
        let border = ['Top', 'Right', 'Bottom', 'Left'].map(side => px(`border${side}Width`));
        let padding = ['Top', 'Right', 'Bottom', 'Left'].map(side => px(`padding${side}`));
        // Размер из стиля точнее offsetWidth (доли px) и не зависит от transform предков.
        let whole = style.boxSizing == 'border-box' ? [0, 0] : [border[1] + border[3] + padding[1] + padding[3], border[0] + border[2] + padding[0] + padding[2]];
        let width = px('width') + whole[0], height = px('height') + whole[1];
        if (Math.abs(width - el.offsetWidth) > 1 || Math.abs(height - el.offsetHeight) > 1) [width, height] = [el.offsetWidth, el.offsetHeight];
        if (!width || !height) return null;

        let clip = style.clipPath || 'none', mask = [style.maskImage, style.webkitMaskImage].find(v => v && v != 'none');
        // Своя маска под предком со скруглением — не форма автора.
        if ('mask' in this.#items.get(el).styles) mask = null;
        let self = this.#items.get(el).frosted || clip != 'none' || !!mask || style.opacity < 1 || style.filter != 'none' || style.mixBlendMode != 'normal' || ROOTS.test(style.willChange);

        let radii = CORNERS.map(corner => {
            let [x, y = x] = split(style[`border${corner}Radius`] || '0');
            return [length(x, width) || 0, length(y, height) || 0];
        });
        // Слой внутри элемента лежит в рамке: его бокс и углы меньше на её толщину.
        let inset = self ? [0, 0, 0, 0] : border;
        if (!self) {
            width -= border[1] + border[3];
            height -= border[0] + border[2];
            radii = radii.map(([x, y], i) => [Math.max(0, x - border[i % 3 ? 1 : 3]), Math.max(0, y - border[i > 1 ? 2 : 0])]);
        }
        if (width <= 0 || height <= 0) return null;

        let contour = null, zoom = 1, cut = false;
        if (settings.shape) {
            let [frame, d] = String(settings.shape).split('|');
            let [w, h] = frame.trim().split(/\s+/).map(Number);
            if (d && w > 0 && h > 0) {
                contour = { d: move_path(d.trim(), width / w, height / h), rule: 'nonzero' };
                zoom = width / w;
            } else
                contour = parse_clip(settings.shape, width, height);
        }
        let figure = !!contour;
        if (!contour && clip != 'none') {
            // Бокс, от которого считается фигура: по умолчанию — вместе с рамкой.
            let edges = /padding-box/.test(clip) ? border : /content-box|fill-box/.test(clip) ? border.map((b, i) => b + padding[i])
                : /margin-box/.test(clip) ? ['Top', 'Right', 'Bottom', 'Left'].map(side => -px(`margin${side}`)) : [0, 0, 0, 0];
            let [w, h] = [width - edges[1] - edges[3], height - edges[0] - edges[2]];
            let id = clip.match(/url\(["']?[^"')]*#([^"')]+)["']?\)/)?.[1];
            contour = id ? clip_reference(decodeURIComponent(id), w, h) : parse_clip(clip, w, h);
            if (contour && (edges[0] || edges[3])) contour.d = move_path(contour.d, 1, 1, edges[3], edges[0]);
            figure = cut = !!contour;
        }
        contour ??= { d: rect_path(width, height, radii), rule: 'nonzero' };

        return { width, height, radii, inset, border, self, contour, figure, cut, mask, zoom, round: radii.some(([x]) => x) };
    }

    #draw(el) {
        let item = this.#items.get(el);
        if (!item?.seen) return;
        let settings = this.#read(el), box = this.#measure(el, settings);
        // Нулевой размер (скрытый элемент): посчитается по ResizeObserver.
        if (!box) return;

        // Форма, размер и настройки прежние — трогать нечего.
        let drawn = JSON.stringify([settings, box]);
        if (drawn == item.drawn && item.filled) return;
        let fenced = (box.self ? box.cut && !box.mask : true) && is_fenced(box.self ? el.parentElement : el);
        Object.assign(item, { box, settings, fenced, drawn });

        let { depth, shift_x, shift_y, shift_bezel, bezel, aberration, blur, saturation, brightness, tint, edge } = settings;
        let { zoom, width, height } = box;
        let bends = item.bends = BENDS && settings.refract;
        // Наибольший сдвиг.
        let reach = Math.ceil(zoom * (Math.abs(depth) + Math.max(Math.abs(shift_x), Math.abs(shift_y)))) || 1;
        // Если сдвиг уводит за кромку, линза больше фигуры на этот запас: backdrop-filter видит фон только под
        // собой. Лишнее срезает clip-path. Фильтру на самом элементе расти некуда.
        let side = shift => Math.ceil(Math.max(0, Math.abs(depth) + shift) * (1 + aberration) * zoom);
        item.pad = !bends || box.self || depth >= 0 && !shift_x && !shift_y ? { top: 0, right: 0, bottom: 0, left: 0 }
            : { top: side(-shift_y), right: side(shift_x), bottom: side(shift_y), left: side(-shift_x) };

        this.#quiet(el, () => {
            if (bends) {
                this.#bend(el, item, {
                    width, height, pad: item.pad, contour: box.contour, flat: settings.edges == 'y' && !box.figure, reach,
                    depth: depth * zoom, shift_x: shift_x * zoom, shift_y: shift_y * zoom,
                    shift_bezel: (shift_bezel || bezel) * zoom, bezel: bezel * zoom, curve: settings.curve,
                });
                [1 + aberration, 1, 1 - aberration].forEach((spread, i) =>
                    item.filter.querySelectorAll('feDisplacementMap')[i].setAttribute('scale', reach * 2 * spread));
            }

            this.#backdrop(el, item, [
                bends && `url("#${item.id}")`,
                blur > 0 && `blur(${blur}px)`,
                saturation != 1 && `saturate(${saturation})`,
                brightness != 1 && `brightness(${brightness})`,
            ].filter(Boolean).join(' ') || 'none');

            // Обрезанный элемент под предком со скруглением: форму держит маска по тому же контуру.
            this.#style(el, 'mask', box.self && fenced ? `${mask_image(box.contour, width, height)} 0px 0px / ${width}px ${height}px no-repeat border-box` : null);

            let [top, right, bottom, left] = box.self ? box.border.map(b => -b) : [0, 0, 0, 0];
            item.layer.style.inset = `${top}px ${right}px ${bottom}px ${left}px`;
            item.layer.style.borderRadius = this.#round(box);
            item.layer.style.setProperty('--glass-tint', tint);
            item.layer.style.setProperty('--glass-edge', edge);

            this.#rim(item);
            this.#place(item);
            el.setAttribute(READY, '');
        });

        this.#watch(el, item);
        this.on_draw(el, box.contour.d);
    }

    #round({ radii }) {
        return `${radii.map(([x]) => `${x}px`).join(' ')} / ${radii.map(([, y]) => `${y}px`).join(' ')}`;
    }

    // Фильтр — на линзе или на самом элементе; null — снять (стекло не видно).
    #backdrop(el, item, value) {
        let host = value == null ? null : item.box.self ? el : item.lens;
        if (item.host && item.host !== host) {
            if (item.host === el) this.#style(el, BACKDROP, null); else item.lens.style.removeProperty(BACKDROP);
        }
        item.host = host;
        item.filled = value ?? '';
        if (host === el) this.#style(el, BACKDROP, value); else host?.style.setProperty(BACKDROP, value);
    }

    // Карта — самое дорогое: считается, только когда изменилось то, от чего она зависит, и не чаще SETTLE.
    // До этого прежняя карта тянется под новый размер.
    #bend(el, item, options) {
        let { width, height, pad } = options, key = JSON.stringify(options);
        set(item.image, { width: width + pad.left + pad.right, height: height + pad.top + pad.bottom });
        clearTimeout(item.wait);
        item.wait = 0;
        if (key == item.key) return;

        let apply = () => {
            item.wait = 0;
            item.key = key;
            item.image.setAttribute('href', map_of(key, options));
            item.bent = performance.now();
        };
        let left = item.key && !maps.has(key) ? SETTLE - (performance.now() - item.bent) : 0;
        if (left > 0) item.wait = setTimeout(apply, left); else apply();
    }

    // Светлая линия по контуру фигуры. У бокса без clip-path грани рисует тень.
    #rim({ id, rim, path, edge, box, settings }) {
        let { width, height, contour, figure } = box, { light } = settings;
        let line = figure || light != null;
        edge.style.display = line ? 'none' : '';
        rim.style.display = line ? '' : 'none';
        if (!line) return;

        // Со стороны света грани яркие, к противоположному углу гаснут.
        if (light != null) {
            let angle = light * Math.PI / 180, [x, y] = [Math.sin(angle), -Math.cos(angle)];
            let half = (Math.abs(x) * width + Math.abs(y) * height) / 2;
            set(rim.firstElementChild, { x1: width / 2 + x * half, y1: height / 2 + y * half, x2: width / 2 - x * half, y2: height / 2 - y * half });
        }
        // Линия лежит на контуре, а обрезка оставляет её внутреннюю половину: у обрезанного элемента она вдвое толще.
        set(path, {
            d: contour.d,
            stroke: light == null ? '#fff' : `url(#${id}-rim)`,
            'stroke-opacity': settings.edge,
            'stroke-width': settings.edge_width * (box.cut ? 2 : 1),
        });
    }

    // Всё, что зависит от видимой части линзы: она сама, контур в её координатах, карта и тонировка.
    #place({ lens, image, box, settings, pad, hidden, fenced }) {
        let { width, height, contour } = box, { top, right, bottom, left } = pad;
        let x = left - hidden.x, y = top - hidden.y, outside = top || right || bottom || left || hidden.x || hidden.y;
        let clip = '', mask = '';

        if (settings.shape && box.figure || outside && (box.round || top || right || bottom || left)) {
            if (fenced) mask = `${mask_image(contour, width, height)} ${x}px ${y}px / ${width}px ${height}px no-repeat`;
            else if (settings.shape && box.figure) clip = `path(${contour.rule}, "${move_path(contour.d, 1, 1, x, y)}")`;
            else clip = `inset(${y}px ${right}px ${bottom}px ${x}px round ${this.#round(box)})`;
        }

        lens.style.inset = `${-y}px ${-right}px ${-bottom}px ${-x}px`;
        lens.style.borderRadius = clip || mask ? '0' : 'inherit';
        lens.style.clipPath = clip;
        lens.style.mask = mask;
        // Градиент — по размеру стекла, без запаса линзы.
        lens.style.backgroundPosition = `${x}px ${y}px`;
        lens.style.backgroundSize = `${width}px ${height}px`;
        set(image, { x: -hidden.x, y: -hidden.y });
    }

    // Часть линзы за левым и верхним краем экрана срезается: если линза вылезла на N px, Chromium портит первые
    // N видимых px — отражает в них фон зеркально. Замер покадровый: двигает стекло не только прокрутка,
    // но и анимация предков. Поэтому он идёт, только пока стекло у этих краёв (NEAR).
    #watch(el, item) {
        if (!item.bends || item.box.self) {
            cancelAnimationFrame(item.frame);
            clearTimeout(item.timer);
            item.edges?.disconnect();
            item.edges = null;
            item.margin = '';
            item.near = item.idle = false;
            this.#trim(item, 0, 0);
            return;
        }
        let margin = `${-item.pad.top - NEAR}px 100000px 100000px ${-item.pad.left - NEAR}px`;
        if (margin == item.margin) return;
        item.margin = margin;
        item.edges?.disconnect();
        item.edges = new IntersectionObserver(entries => {
            item.near = entries.at(-1).intersectionRatio < .999;
            if (!item.near) this.#trim(item, 0, 0);
            this.#follow(el);
        }, { rootMargin: margin, threshold: [0, .5, .999] });
        item.edges.observe(el);
    }

    #follow(el) {
        let item = this.#items.get(el);
        if (!item) return;
        cancelAnimationFrame(item.frame);
        clearTimeout(item.timer);
        item.still = 0;
        item.idle = false;
        if (item.seen && item.near) this.#track(el, item);
    }

    #track(el, item) {
        let { left, top } = el.getBoundingClientRect(), { box, pad } = item;
        let moved = this.#trim(item,
            Math.min(Math.max(0, Math.ceil(pad.left - left - box.inset[3])), box.width + pad.left),
            Math.min(Math.max(0, Math.ceil(pad.top - top - box.inset[0])), box.height + pad.top),
        );
        item.still = moved || item.left != left || item.top != top ? 0 : item.still + 1;
        Object.assign(item, { left, top });
        item.idle = item.still > STILL;
        let next = () => this.#track(el, item);
        // Стоит на месте (липкая шапка) — проверять редко; фоновая вкладка кадров не получает.
        if (item.idle) item.timer = setTimeout(() => { item.frame = requestAnimationFrame(next); }, IDLE);
        else item.frame = requestAnimationFrame(next);
    }

    #trim(item, x, y) {
        if (x == item.hidden.x && y == item.hidden.y) return false;
        item.hidden = { x, y };
        this.#place(item);
        return true;
    }

    #release(el) {
        let item = this.#items.get(el);
        this.#rest(item);
        this.#io.unobserve(el);
        this.#ro.unobserve(el);
        this.#pending.delete(el);
        this.#moving.delete(el);
        for (let name of Object.keys(item.styles)) this.#style(el, name, null);
        item.layer.remove();
        el.removeAttribute(READY);
        if (!el.getAttribute('style')) el.removeAttribute('style');
        this.#items.delete(el);
        disown(el, this);
    }

    // Перечитать форму и настройки; новые элементы под target — взять под управление.
    // Элементы, ушедшие из DOM (их перерисовал App, Vue и т. п.), отпускаются.
    refresh(target = this.#params.target) {
        for (let el of this.elements) if (!el.isConnected) this.#release(el);
        let fresh = [];
        for (let el of elements(target)) {
            if (!el.isConnected) continue;
            // Перерисовка могла выбросить слой вместе с содержимым.
            if (this.#items.has(el) && this.#items.get(el).layer.parentNode !== el) this.#release(el);
            if (this.#items.has(el)) fresh.push(el); else this.#bind(el);
        }
        for (let el of fresh) this.#items.get(el).drawn = '';
        this.#schedule(fresh);
        return this;
    }

    // Разобрать: снять наблюдатели и слушатели, убрать слои, вернуть элементам прежние стили.
    destroy() {
        this.#abort.abort();
        cancelAnimationFrame(this.#frame);
        this.#frame = 0;
        for (let el of this.elements) this.#release(el);
        this.#io.disconnect();
        this.#ro.disconnect();
        this.#mo.disconnect();
    }
}
