import { element, elements, find, own, ready, rescannable } from '../_traits/hasInstanceSymbol.js';
import { deepMerge } from '../_traits/merge.js';
import { RULES, glue, text } from './_engine.js';
import { cased, first, forget, hanging, ink, last } from './_optical.js';

const CALLBACKS = ['before_init', 'on_init', 'before_apply', 'on_apply'];

// overrides: false и ответ false из before_apply — все правила выключены
const OFF = Object.fromEntries(Object.keys(RULES).map(rule => [rule, false]));

// Общие на все инстансы: исходный текст узла до первой правки и то, что записано последним
const originals = new WeakMap();
const written = new WeakMap();
// Сдвинутые блоки: [свойство, что стояло в style до сдвига, что записали]
const shifts = new WeakMap();

// Склейка идёт сквозь элементы с display: inline / contents — их текст часть строки соседей.
// Прочие — границы прогона; блочные к тому же заканчивают строку (там работает last_word)
const display = el => getComputedStyle(el).display;
const flows = mode => /^(inline|contents)$/.test(mode);
const inline = node => node.nodeType == Node.TEXT_NODE || flows(display(node));
// значение style.whiteSpace, при котором значим только перевод строки: он кончает строку, как <br>
const breaks = space => /^(pre-line|preserve-breaks)/.test(space);
// значение style.whiteSpace, при котором значимы и пробелы: такой текст не трогаем
const preformatted = space => /^(pre|break-spaces)/.test(space) && !breaks(space);

// Узел стоит в строке вместе с соседями: текст, inline, contents, inline-block
const in_line = (node, mode) => node.nodeType == Node.TEXT_NODE
    ? /\S/.test(node.nodeValue)
    : node.nodeType == Node.ELEMENT_NODE && /^(inline|contents)/.test(mode ?? display(node));
// Сосед по DOM стоит в строке. Пробелы, комментарии и скрытые элементы не в счёт, <br> строку кончает
const touches = (node, side) => {
    for (; node; node = node[side]) {
        let mode = node.nodeType == Node.ELEMENT_NODE ? display(node) : null;
        if (in_line(node, mode)) return node.nodeName != 'BR';
        if (mode && mode != 'none') return false;
    }
    return false;
};

// Крайний слева (справа) текст строки, если до него в ней ничего нет. false - строку начинает не
// текст: иконка, плашка с отступом, псевдоэлемент. undefined - внутри пусто
function edge(el, side) {
    let left = side == 'left', Side = left ? 'Left' : 'Right';
    let away = style => style.display == 'none' || /^(absolute|fixed)$/.test(style.position);

    let pseudo = getComputedStyle(el, left ? '::before' : '::after');
    if (!/^(none|normal|)$/.test(pseudo.content) && !away(pseudo)) return false;

    for (let node = left ? el.firstChild : el.lastChild; node; node = left ? node.nextSibling : node.previousSibling) {
        if (node.nodeType == Node.TEXT_NODE) {
            if (/[^ \t\r\n\f]/.test(node.nodeValue)) return node;
            continue;
        }
        if (node.nodeType != Node.ELEMENT_NODE) continue;

        let style = getComputedStyle(node);
        if (away(style)) continue;
        if (node.nodeName == 'BR') { if (left) return false; continue; }
        if (!/^(inline|contents|inline-block)$/.test(style.display) || style.float != 'none'
            || [`margin${Side}`, `border${Side}Width`, `padding${Side}`].some(prop => parseFloat(style[prop]))) return false;

        let found = edge(node, side);
        if (found !== undefined) return found;
        if (node.getBoundingClientRect().width) return false; // картинка, svg, пустой inline-block
    }
}

// В блоке только строки: ни блоков, ни обтекания внутри
const solid = el => [...el.children].every(child => {
    let { display: mode, position, float } = getComputedStyle(child);
    if (mode == 'none' || /^(absolute|fixed)$/.test(position)) return true;
    return float == 'none' && (flows(mode) ? solid(child) : mode.startsWith('inline'));
});

// Пустой style="" после снятия сдвига. Атрибут сначала читается: Chrome пишет его лениво, и без чтения
// он вернулся бы пустым
const tidy = el => { if (el.getAttribute('style') === '') el.removeAttribute('style'); };

// Сдвиг блока, в em его кегля: x - весь текст, indent - дополнительно первая строка. null - не нужен
function offset(block, rules_of) {
    let box = getComputedStyle(block);
    if (!/^(block|flow-root|list-item)$/.test(box.display) || box.direction == 'rtl'
        || !box.writingMode.startsWith('horizontal')) return null;
    if (box.display == 'list-item' && box.listStylePosition == 'inside' && box.listStyleType != 'none') return null;

    if (/center/.test(box.textAlign)) return null;
    let side = /^(right|end)$/.test(box.textAlign) ? 'right' : 'left';

    let node = edge(block, side);
    if (!node) return null;
    let rules = rules_of(node.parentNode);
    if (!rules.optical && !rules.hanging || !solid(block)) return null;

    let style = getComputedStyle(node.parentNode), size = parseFloat(box.fontSize);
    let scale = parseFloat(style.fontSize) / size, spacing = (parseFloat(style.letterSpacing) || 0) / size;
    let line = node.nodeValue.replace(/^[ \t\r\n\f]+|[ \t\r\n\f]+$/g, '');

    // letter-spacing стоит и после последней буквы: при выравнивании вправо он тоже отодвигает её от края
    if (side == 'right') {
        let letter = last(line);
        return rules.optical && /\S/.test(letter) ? { x: ink(cased(letter, style), style).end * scale + spacing, indent: 0 } : null;
    }

    // text-indent наследуют inline-block внутри строки: с ними пунктуация остаётся в строке
    let marks = hanging(line, rules.hanging);
    if (marks && [...block.querySelectorAll('*')].some(el => !/^(inline|contents|none)$/.test(display(el)))) marks = '';

    let letter = first(line.slice(marks.length));
    return {
        x: rules.optical && /\S/.test(letter) ? -ink(cased(letter, style), style).start * scale : 0,
        indent: marks ? -(ink(marks, style).width * scale + marks.length * spacing) : 0,
    };
}

export default class Typograf {

    static #CONFIG = ['target', 'root'];

    #params = {};
    #methods = {};
    #states = new Map();
    #done = new WeakSet();
    #io = null;
    #mo = null;
    #width = innerWidth;
    #timer = null;
    #optical = false;

    static find = find;

    // Дождаться экземпляра на элементе: Promise, который разрешится, когда Typograf возьмёт элемент.
    static ready = (target, options) => ready(target, Typograf, options);

    // Типографика строки без DOM: Typograf.text('в доме') → 'в доме'
    static text = (str, rules) => text(str, rules);

    get params() { return this.#params; }

    get elements() { return [...this.#states.keys()]; }

    clone(params = {}) {
        // Параметры исходного экземпляра, поверх — переданные: обычные объекты сливаются вглубь,
        // массивы, элементы и хуки заменяются, undefined не перебивает (см. _traits/merge.js).
        return new Typograf(deepMerge(this.#params, this.#methods, params, { parent: this }));
    }

    constructor(params) {
        params = {
            target: '[typograf]',
            root: null,
            live: false,
            lazy: true,
            rules: {},
            overrides: {},
            skip: 'script, style, noscript, template, code, pre, textarea, kbd, samp, var, svg, math, '
                + '[contenteditable]:not([contenteditable="false"]), [typograf-skip]',
            ...Object.fromEntries(CALLBACKS.map(k => [k, () => {}])),
            ...params
        };

        for (let [key, value] of Object.entries(params))
            if (typeof value == "function" && !Typograf.#CONFIG.includes(key)) {
                this[key] = value.bind(this);
                this.#methods[key] = value;
            } else
                this.#params[key] = value;

        this.#params.rules = { ...RULES, ...this.#params.rules };

        this.before_init(this.#params);

        let root = this.#params.root == null ? null : element(this.#params.root) ?? null;

        // ленивость: цель обрабатывается, когда до неё остаётся не больше экрана
        this.#io = new IntersectionObserver(entries => {
            for (let entry of entries) {
                let st = this.#states.get(entry.target);
                if (!st) continue;
                st.near = entry.isIntersecting;
                if (st.near && st.dirty) this.#apply(entry.target);
            }
        }, { root, rootMargin: '100%' });

        this.#mo = new MutationObserver(records => this.#mutated(records));
        if (this.#params.live && rescannable(this.#params.target))
            this.#mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true });

        window.addEventListener('resize', this.#resized, { passive: true });
        document.fonts?.addEventListener?.('loading', this.#fonts);
        this.#fonts();

        for (let el of elements(this.#params.target)) this.#bind(el);

        this.on_init(this.#params);
    }

    // явный observe берёт и отпущенные раньше элементы
    observe(target) {
        for (let el of elements(target)) {
            this.#done.delete(el);
            this.#bind(el);
        }
        return this;
    }

    // перестать обрабатывать, вернуть исходный текст и снять сдвиги
    unobserve(target) {
        for (let el of elements(target)) {
            this.#done.add(el);
            this.#release(el);
        }
        return this;
    }

    // Обработать сейчас, мимо ленивости и не дожидаясь MutationObserver. Кроме целей берёт и элементы
    // внутри них: так текст готов до замера или до разбивки на строки
    apply(target) {
        for (let el of target == null ? this.elements : elements(target)) {
            if (this.#states.has(el)) { this.#apply(el); continue; }
            let owner = this.#target_of(el);
            if (owner) this.#call('on_apply', owner, this.#process(this.#block_of(el, owner)));
        }
        return this;
    }

    // Типографика строки по правилам элемента, в котором она стоит (или встанет): overrides,
    // before_apply, skip и white-space. Без элемента — по общим правилам
    text(str, el) {
        if (!el) return text(str, this.#params.rules);
        let { whiteSpace } = getComputedStyle(el);
        if (this.#skipped(el) || preformatted(whiteSpace)) return str;
        return text(str, this.#rules_for(el, breaks(whiteSpace)));
    }

    // Пересканировать target, отпустить ушедшие из DOM, пересчитать цели у экрана
    refresh() {
        this.#scan();
        for (let [el, st] of this.#states) {
            st.dirty = true;
            if (st.near || !this.#params.lazy) this.#apply(el);
        }
        return this;
    }

    #scan() {
        for (let el of this.#states.keys()) if (!el.isConnected) this.#release(el);
        if (rescannable(this.#params.target))
            for (let el of elements(this.#params.target)) if (!this.#done.has(el)) this.#bind(el);
    }

    destroy() {
        for (let el of [...this.#states.keys()]) this.#release(el);
        this.#io.disconnect();
        this.#mo.disconnect();
        window.removeEventListener('resize', this.#resized);
        document.fonts?.removeEventListener?.('loading', this.#fonts);
        clearTimeout(this.#timer);
    }

    // На другой ширине media-запрос мог сменить white-space, display или скрыть <br>: строки
    // собираются заново. Высота (панель мобильного браузера) ни на что не влияет
    #resized = () => {
        if (innerWidth === this.#width) return;
        clearTimeout(this.#timer);
        this.#timer = setTimeout(() => {
            this.#width = innerWidth;
            this.#recount();
        }, 100);
    };

    // Пока грузится свой шрифт, поля букв измеряются по запасному: догрузился - пересчёт. Ждём сами
    // шрифты, а не событие loadingdone: WebKit его не шлёт, а грузящийся шрифт показывает со статусом error
    #fonts = () => {
        let faces = [...document.fonts ?? []];
        Promise.allSettled(faces.filter(face => !/^(un)?loaded$/.test(face.status)).map(face => face.loaded)).then(() => {
            forget();
            if (this.#optical) this.#recount();
        });
    };

    #recount() {
        for (let [el, st] of this.#states) {
            st.dirty = true;
            if (st.near || !this.#params.lazy) this.#apply(el, true);
        }
    }

    #bind(el) {
        if (this.#states.has(el)) return;
        let owner = find(el);
        if (owner instanceof Typograf && owner !== this) {
            console.warn('Typograf: элемент уже обрабатывается другим Typograf — пропущен', el);
            return;
        }
        own(el, this);

        // начальная обработка синхронно, если цель у экрана: без мигания сырого текста
        // body и html всегда у экрана: при height: 100% их рамка уезжает при прокрутке, а содержимое — нет
        let page = el === document.body || el === document.documentElement;
        let st = { near: page || !this.#params.lazy || Typograf.#near(el), dirty: true };
        this.#states.set(el, st);

        if (!this.#params.live) this.#mo.observe(el, { childList: true, subtree: true, characterData: true });
        if (!page) this.#io.observe(el);
        if (st.near) this.#apply(el);
    }

    #release(el) {
        if (!this.#states.has(el)) return;
        this.#states.delete(el);
        this.#io.unobserve(el);
        this.#restore(el);
        if (find(el) === this) own(el, undefined);
    }

    static #near(el) {
        let r = el.getBoundingClientRect(), h = innerHeight, w = innerWidth;
        return r.bottom >= -h && r.top <= 2 * h && r.right >= -w && r.left <= 2 * w;
    }

    #skipped(node) {
        let el = node.nodeType == Node.ELEMENT_NODE ? node : node.parentElement;
        try { return !!el?.closest(this.#params.skip); } catch { return false; }
    }

    // Правила элемента: общие, поверх них — overrides предков и его собственные, от внешнего к внутреннему
    #cascade(el, memo) {
        if (!el) return this.#params.rules;
        if (memo.has(el)) return memo.get(el);

        let rules = this.#cascade(el.parentElement, memo);
        for (let [selector, change] of Object.entries(this.#params.overrides)) {
            let hit; try { hit = el.matches(selector); } catch { hit = false; }
            if (hit) rules = change === false ? OFF : change === true ? this.#params.rules : { ...rules, ...change };
        }
        memo.set(el, rules);
        return rules;
    }

    // Правила для текста, который лежит прямо в элементе
    #rules_for(el, lines, memo = new Map()) {
        let rules = Object.keys(this.#params.overrides).length ? this.#cascade(el, memo) : this.#params.rules;
        if (this.#methods.before_apply) {
            rules = { ...rules };
            if (this.#call('before_apply', el, rules) === false) rules = OFF;
        }
        return lines ? { ...rules, lines } : rules;
    }

    // цель, внутри которой лежит узел
    #target_of(node) {
        for (let p = node; p; p = p.parentNode)
            if (this.#states.has(p)) return p;
        return null;
    }

    // ближайший блок узла: подъём по inline-предкам, не выше цели
    #block_of(node, target) {
        let p = node.nodeType == Node.ELEMENT_NODE ? node : node.parentNode;
        while (p && p !== target && inline(p) && p.parentNode) p = p.parentNode;
        return p;
    }

    // Что пересчитать после вставки или удаления узлов. Отдельный блок строк вокруг себя не меняет: нужен
    // только он сам, а не весь родитель. Иначе — блок, в котором всё произошло
    #parts_of(record, target) {
        let { target: parent, addedNodes, removedNodes } = record;
        let whole = () => [this.#block_of(parent, target)];
        if (inline(parent)) return whole();

        for (let node of removedNodes) {
            if (node.nodeType == Node.TEXT_NODE && in_line(node)) return whole();
            if (node.nodeType == Node.ELEMENT_NODE
                && (touches(record.previousSibling, 'previousSibling') || touches(record.nextSibling, 'nextSibling'))) return whole();
        }

        let parts = [];
        for (let node of addedNodes) {
            if (node.parentNode !== parent) continue; // уже ушёл: об этом есть своя запись
            if (in_line(node)) return whole();
            if (node.nodeType != Node.ELEMENT_NODE) continue;
            if (touches(node.previousSibling, 'previousSibling') || touches(node.nextSibling, 'nextSibling')) return whole();
            parts.push(node);
        }
        return parts;
    }

    #mutated(records) {
        let blocks = new Map();
        let shifted = new Set();
        let live = false;

        for (let r of records) {
            if (r.type == 'childList' && [...r.addedNodes, ...r.removedNodes].some(n => n instanceof Element))
                live = this.#params.live;

            let target = this.#target_of(r.target);
            if (!target) continue;

            // правки внутри пропускаемого (код, редактор, лог) и вставка/удаление целых
            // пропускаемых элементов текст цели не меняют
            if (this.#skipped(r.target)) continue;
            if (r.type == 'childList' && [...r.addedNodes, ...r.removedNodes]
                    .every(n => n instanceof Element && this.#skipped(n))) continue;

            if (r.type == 'characterData') {
                let node = r.target;
                if (node.nodeValue === written.get(node)) continue;
                // внешняя правка: новое значение — новый оригинал
                originals.delete(node);
                written.delete(node);
            }

            let st = this.#states.get(target);
            st.dirty = true;
            if (!st.near) continue;

            let set = blocks.get(target) ?? new Set();
            for (let part of r.type == 'childList' ? this.#parts_of(r, target) : [this.#block_of(r.target, target)]) set.add(part);
            blocks.set(target, set);

            // состав сдвинутого блока сменился, а обойдутся только вставленные части (SplitText
            // заменил текст блоками-строками): сдвиг самого блока пересматривается
            let box = this.#box_of(r.target, target);
            if (shifts.has(box)) shifted.add(box);
        }

        for (let [target, set] of blocks) {
            // блок внутри другого из набора обойдётся вместе с ним
            let covered = block => {
                for (let p = block; p !== target && (p = p.parentNode);)
                    if (set.has(p)) return !preformatted(getComputedStyle(block.parentNode).whiteSpace);
                return false;
            };
            this.#states.get(target).dirty = false;
            let changed = [...set].filter(block => block.isConnected && !covered(block));
            if (!changed.length) continue;
            this.#call('on_apply', target, [...new Set(changed.flatMap(block => this.#process(block)))]);
        }

        shifted = [...shifted].filter(box => box.isConnected && shifts.has(box));
        if (shifted.length) this.#align(shifted);

        if (live) this.#scan();
    }

    // quiet — пересчёт без повода со стороны текста: хук вызывается, только если он что-то изменил
    #apply(el, quiet = false) {
        let st = this.#states.get(el);
        if (!st) return;
        st.dirty = false;
        let changed = this.#process(el);
        if (!quiet || changed.length) this.#call('on_apply', el, changed);
    }

    // Обойти поддерево, разбить текст на прогоны и склеить каждый. Возвращает элементы, чей текст изменился
    #process(block) {
        if (this.#skipped(block)) return [];

        let runs = [], run = [];
        let close = tail => { if (run.length) runs.push([run, tail]); run = []; };

        // предки уже проверены: skip смотрим только на самом элементе
        let skips = node => { try { return node.matches(this.#params.skip); } catch { return false; } };

        // правила текста — по элементу, в котором он лежит; memo — каскад overrides на один обход
        let rules = new Map(), memo = new Map();
        // блоки, чей сдвиг пересмотреть: сдвинутые раньше и те, где правила выравнивания включены
        let boxes = new Set(shifts.has(block) ? [block] : []);

        let walk = (parent, space) => {
            for (let node of parent.childNodes) {
                if (node.nodeType == Node.TEXT_NODE) {
                    if (!rules.has(parent)) rules.set(parent, this.#rules_for(parent, breaks(space), memo));
                    run.push(node);
                    continue;
                }
                if (node.nodeType != Node.ELEMENT_NODE) continue;
                if (shifts.has(node)) boxes.add(node);

                let { display: mode, whiteSpace } = getComputedStyle(node);
                let skip = skips(node) || preformatted(whiteSpace);

                // скрытый элемент строку не прерывает; его собственный текст — отдельные прогоны
                if (mode == 'none') {
                    if (skip || node.nodeName == 'BR') continue;
                    let outer = run;
                    run = [];
                    walk(node, whiteSpace);
                    close(true);
                    run = outer;
                    continue;
                }

                if (node.nodeName == 'BR') { close(true); continue; }
                if (flows(mode) && !skip) { walk(node, whiteSpace); continue; }

                // граница прогона: блок, inline-block, замещаемый или пропускаемый элемент
                let block = !mode.startsWith('inline');
                close(block);
                if (!skip) walk(node, whiteSpace), close(block);
            }
        };

        let { whiteSpace } = getComputedStyle(block);
        if (preformatted(whiteSpace)) return [];
        walk(block, whiteSpace);
        close(true);

        let changed = new Set();
        for (let [nodes, tail] of runs) {
            let parts = nodes.map(n => originals.has(n) && n.nodeValue === written.get(n) ? originals.get(n) : n.nodeValue);
            let out = glue(parts, nodes.map(n => rules.get(n.parentNode)), tail);

            nodes.forEach((node, i) => {
                if (!originals.has(node) || node.nodeValue !== written.get(node)) originals.set(node, node.nodeValue);
                written.set(node, out[i]);
                if (node.nodeValue !== out[i]) node.nodeValue = out[i], changed.add(node.parentNode);
            });
        }

        for (let [el, { optical, hanging }] of rules)
            if (optical || hanging) boxes.add(this.#box_of(el, this.#target_of(el)));
        if (boxes.size) this.#align(boxes, rules, memo);

        return [...changed];
    }

    // Блок, в строках которого стоит элемент: подъём и через inline-block, не выше цели
    #box_of(node, target) {
        let el = node.nodeType == Node.ELEMENT_NODE ? node : node.parentElement;
        while (el !== target && el.parentElement && /^(inline|contents)/.test(display(el))) el = el.parentElement;
        return el;
    }

    // Сдвинуть блоки так, чтобы на границе стоял контур крайней буквы, а не её место. Внешний размер
    // блока не меняется (одна сторона уменьшается на столько же, на сколько растёт другая): соседи
    // стоят, строки переносятся там же. Замеры и записи - порознь, чтобы не считать вёрстку на каждый блок
    #align(boxes, rules = new Map(), memo = new Map()) {
        this.#optical = true;
        let rules_of = el => {
            if (this.#skipped(el)) return OFF;
            if (!rules.has(el)) rules.set(el, this.#rules_for(el, false, memo));
            return rules.get(el);
        };

        // Переход на margin или padding исказил бы замер (значение на полпути) и двигал бы текст на глазах
        let held = [];
        for (let box of boxes)
            if (/[1-9]/.test(getComputedStyle(box).transitionDuration)) {
                held.push([box, box.style.getPropertyValue('transition'), box.style.getPropertyPriority('transition')]);
                box.style.setProperty('transition', 'none', 'important');
            }

        for (let box of boxes) this.#unshift(box);

        let plans = [];
        for (let box of boxes) {
            let { x, indent } = offset(box, rules_of) ?? {};
            if (!x && !indent) continue;

            let style = getComputedStyle(box), size = parseFloat(style.fontSize);
            let plan = [], move = (prop, em) => {
                if (Math.abs(em) < 0.001) return;
                let base = parseFloat(style.getPropertyValue(prop)) || 0;
                let value = `${em.toFixed(4)}em`;
                plan.push([prop, base ? `calc(${base}px + ${value})` : value]);
            };

            // Хватает внутреннего отступа - сдвигается он, и фон с рамкой стоят на месте; иначе margin
            let inner = parseFloat(style.paddingLeft) + x * size >= 0 && parseFloat(style.paddingRight) - x * size >= 0;
            let kind = inner ? 'padding' : 'margin';
            move(`${kind}-left`, x);
            move(`${kind}-right`, -x);
            move('text-indent', indent);
            if (plan.length) plans.push([box, plan]);
        }

        for (let [box, plan] of plans)
            shifts.set(box, plan.map(([prop, value]) => {
                let before = box.style.getPropertyValue(prop);
                box.style.setProperty(prop, value);
                return [prop, before, box.style.getPropertyValue(prop)];
            }));

        for (let [box] of held) getComputedStyle(box).marginLeft; // новые значения приняты без перехода
        for (let [box, value, priority] of held) {
            box.style.setProperty('transition', value, priority);
            tidy(box);
        }
    }

    // Снять сдвиг. Свойство, которое с тех пор переписал кто-то другой, остаётся его
    #unshift(box) {
        for (let [prop, before, value] of shifts.get(box) ?? [])
            if (box.style.getPropertyValue(prop) === value) box.style.setProperty(prop, before);
        if (shifts.delete(box)) tidy(box);
    }

    // вернуть исходный текст узлам, которые с тех пор никто не менял
    #restore(el) {
        if (this.#optical)
            for (let box of [el, ...el.querySelectorAll('*')]) if (shifts.has(box)) this.#unshift(box);

        let walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let node; (node = walker.nextNode());) {
            if (originals.has(node) && node.nodeValue === written.get(node))
                node.nodeValue = originals.get(node);
            originals.delete(node);
            written.delete(node);
        }
    }

    // ошибка в пользовательском хуке не должна ронять обработку
    #call(hook, ...args) {
        try { return this[hook](...args); } catch (e) { console.error(e); }
    }
}
