import { disown, element, elements, expose, find, own, ready, rescannable } from '../_traits/hasInstanceSymbol.js';
import { deepMerge } from '../_traits/merge.js';


const active = el => ['active', 'activating'].includes(el.getAttribute('state'));
const init = el => el.hasAttribute('state') || el.setAttribute('state', 'inactive');

export default class Toggle {

    #params = {};
    #methods = {};
    // Элемент → его последний переход: кадры и таймер прерванного перехода видят, что устарели.
    // Отдельно для триггеров и целей: один элемент может быть и тем и другим.
    #passes = { trigger: new WeakMap(), target: new WeakMap() };
    #pending = new Set();
    // Куда идёт триггер, пока переход не закончен. Меняется синхронно, а state — только в
    // requestAnimationFrame, поэтому второй клик в том же кадре видит первый.
    #goals = new WeakMap();
    #anchors = new Map();
    #triggers = [];
    // Слушатели каждого триггера: refresh() снимает ушедший из DOM, не трогая остальных.
    #listeners = new Map();
    #last = null;
    #abort = new AbortController();
    // Индикатор и триггер, за которым он следует (последний начавший активацию).
    #indicator = null;
    #current = null;
    // ResizeObserver: пересчёт индикатора и доводка, отложенная до показа скрытых табов.
    #resize = null;
    #deferred = null;
    // До конца конструктора индикатор и доводка — без анимации: страница только открылась.
    #ready = false;

    static find = find;

    // Дождаться экземпляра на элементе: Promise, который разрешится, когда Toggle возьмёт элемент.
    static ready = (target, options) => ready(target, Toggle, options);

    get params() {return this.#params;}

    clone(params) {
        // Параметры исходного экземпляра, поверх — переданные: обычные объекты сливаются вглубь,
        // массивы, элементы и хуки заменяются, undefined не перебивает (см. _traits/merge.js).
        return new Toggle(deepMerge(this.#params, this.#methods, params, { parent: this }));
    }

    constructor(params) {
        params = {
            duration: 0,
            trigger: '[trigger]',
            target: null,
            allow_interrupt: false,
            action: 'click',
            anchor: false,
            keep_history: false,
            group: false,
            indicator: null,
            reveal: false,
            keyboard: false,

            before_activate:    () => {},
            on_activate:        () => {},
            before_deactivate:  () => {},
            on_deactivate:      () => {},

            before_activated:   () => {},
            on_activated:       () => {},
            before_deactivated: () => {},
            on_deactivated:     () => {},

            before_init: () => {},
            on_init:     () => {},

            ...params
        };

        if (params.keep_history) params.anchor ||= true;

        for (let [key, value] of Object.entries(params))
            if (typeof value == "function" && key != 'trigger' && key != 'target' && key != 'indicator') {
                this[key] = value.bind(this);

                this.#methods[key] = value;
            } else
                this.#params[key] = value;

        this.before_init(this.#params);

        let signal = this.#abort.signal;

        for (let trigger of elements(this.#params.trigger))
            this.#bind(trigger);
        this.#rove();

        let indicator = this.#params.indicator;
        this.#indicator = element(typeof indicator == 'function' ? indicator(this) : indicator) ?? null;

        if (this.#params.anchor) {
            this.#applyHash();
            if (this.#params.keep_history)
                window.addEventListener('hashchange', () => this.#applyHash(), { signal });
        }

        // Стартовый активный триггер из разметки: якорь его не выбрал — доводим и ставим индикатор.
        if (!this.#current && (this.#current = this.#triggers.filter(active).at(-1) ?? null))
            this.#reveal(this.#current);

        if (this.#indicator) {
            this.#indicate();
            this.#observe();
            // Индикатор вне прокручиваемой ленты следует за ней; внутри ленты координаты не меняются.
            document.addEventListener('scroll', e => {
                let t = e.target;
                if (t !== document && this.#current && t.contains(this.#current) && !t.contains(this.#indicator))
                    this.#indicate(true);
            }, { capture: true, passive: true, signal });
        }

        this.#ready = true;

        this.on_init(this.#params);
    }

    #bind(trigger) {
        own(trigger, this);
        this.#triggers.push(trigger);
        expose(trigger, {
            toggle:     () => this.toggle(trigger),
            activate:   () => this.activate(trigger),
            deactivate: () => this.deactivate(trigger)
        });
        init(trigger);
        this.#targets(trigger).forEach(init);
        this.#aria(trigger, active(trigger));

        let id = this.#anchorId(trigger);
        if (id) this.#anchors.set(id, trigger);

        let listeners = new AbortController(), signal = listeners.signal;
        this.#listeners.set(trigger, listeners);

        if (this.#params.action == 'hover') {
            trigger.addEventListener('mouseenter', () => this.activate(trigger), { signal });
            trigger.addEventListener('mouseleave', () => this.deactivate(trigger), { signal });
        } else
            trigger.addEventListener(this.#params.action, () => this.toggle(trigger), { signal });

        if (this.#params.keyboard)
            trigger.addEventListener('keydown', e => this.#key(trigger, e), { signal });

        this.#resize?.observe(trigger);
    }

    #unbind(trigger) {
        this.#listeners.get(trigger)?.abort();
        this.#listeners.delete(trigger);
        this.#resize?.unobserve(trigger);
        disown(trigger, this, ['toggle', 'activate', 'deactivate']);
    }

    // Пересканировать trigger (селектор или функция): ушедшие из DOM триггеры снять, новые
    // привязать. Нужен, когда триггеры перерисовывает App, Vue и т. п.: о них Toggle не знает.
    refresh() {
        let gone = this.#triggers.filter(t => !t.isConnected);
        gone.forEach(t => this.#unbind(t));
        this.#triggers = this.#triggers.filter(t => t.isConnected);
        for (let [id, t] of this.#anchors) if (!t.isConnected) this.#anchors.delete(id);
        if (gone.includes(this.#last)) this.#last = null;

        if (rescannable(this.#params.trigger))
            for (let trigger of elements(this.#params.trigger))
                if (!this.#triggers.includes(trigger)) this.#bind(trigger);

        // Вкладки отрисовались после создания Toggle: таб из ссылки выбирается сейчас.
        let linked = this.#params.anchor && this.#anchors.get(location.hash.slice(1));
        if (linked && !this.#on(linked)) this.#act(linked, true, true);

        if (!this.#current?.isConnected)
            this.#current = this.#triggers.filter(t => this.#on(t)).at(-1) ?? null;
        this.#rove();
        this.#indicate(true);
        return this;
    }

    // Разобрать: снять обработчики (в том числе hashchange на window), таймеры переходов и
    // ResizeObserver. state на триггерах и целях и переменные индикатора остаются как есть.
    destroy() {
        this.#abort.abort();
        this.#listeners.forEach(listeners => listeners.abort());
        this.#listeners.clear();
        this.#resize?.disconnect();
        this.#resize = this.#deferred = this.#indicator = this.#current = null;
        this.#pending.forEach(clearTimeout);
        this.#pending.clear();
        // Кадр, уже стоящий в очереди, тоже не должен менять state.
        this.#passes = { trigger: new WeakMap(), target: new WeakMap() };
        this.#goals = new WeakMap();
        this.#triggers.forEach(trigger => disown(trigger, this, ['toggle', 'activate', 'deactivate']));
        this.#triggers = [];
        this.#anchors.clear();
    }

    #targets(trigger) {
        let target = this.#params.target;

        if (typeof target == "function") target = target(trigger);
        target ??= trigger.getAttribute('target');

        return elements(target);
    }

    // anchor: true или 'trigger' — в hash id триггера, иначе id единственной цели;
    // 'target' — наоборот: ссылка ведёт на панель, а не на кнопку вкладки.
    #anchorId(trigger) {
        let anchor = this.#params.anchor;
        if (!anchor) return null;

        let target = () => {
            let targets = this.#targets(trigger);
            return targets.length === 1 && targets[0].id || null;
        };
        return anchor == 'target' ? target() || trigger.id || null : trigger.id || target();
    }

    // role="tab" — aria-selected; aria-expanded, заданный в разметке (аккордеон), — тоже.
    // tabindex здесь не трогается: без навигации стрелками (keyboard) неактивные вкладки ушли бы
    // из Tab-обхода.
    #aria(trigger, on) {
        if (trigger.getAttribute('role') == 'tab') trigger.setAttribute('aria-selected', on);
        if (trigger.hasAttribute('aria-expanded')) trigger.setAttribute('aria-expanded', on);
    }

    // Состояние с учётом незаконченного перехода, у которого state ещё не записан.
    #phase(trigger) { return this.#goals.get(trigger) ?? trigger.getAttribute('state') ?? 'inactive'; }
    #on(trigger) { return ['active', 'activating'].includes(this.#phase(trigger)); }

    // keyboard: в Tab-обходе один триггер — активный, а без активного первый доступный.
    #rove() {
        if (!this.#params.keyboard) return;
        let stop = this.#triggers.filter(t => this.#on(t)).at(-1) ?? this.#triggers.find(Toggle.#enabled) ?? this.#triggers[0];
        this.#triggers.forEach(t => t.tabIndex = t === stop ? 0 : -1);
    }

    static #enabled(trigger) {
        return !trigger.disabled && trigger.getAttribute('aria-disabled') != 'true';
    }

    // Стрелки ходят по кругу, Home и End — к краям, фокус сразу включает триггер. Вертикальная
    // лента (aria-orientation="vertical" на tablist) — ↑/↓, горизонтальная — ←/→ с учётом RTL.
    #key(trigger, e) {
        if (e.defaultPrevented || e.target !== trigger || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;

        let list = this.#triggers.filter(t => t === trigger || Toggle.#enabled(t) && t.getClientRects().length),
            at = list.indexOf(trigger),
            vertical = trigger.closest('[aria-orientation]')?.getAttribute('aria-orientation') == 'vertical',
            [back, forth] = vertical ? ['ArrowUp', 'ArrowDown']
                : getComputedStyle(trigger).direction == 'rtl' ? ['ArrowRight', 'ArrowLeft'] : ['ArrowLeft', 'ArrowRight'],
            to = { [back]: at - 1, [forth]: at + 1, Home: 0, End: list.length - 1 }[e.key];
        if (to === undefined) return;

        e.preventDefault();
        let next = list[(to + list.length) % list.length];
        next.focus();
        this.#act(next, true, this.#revealing);
    }

    // history.state сохраняется: его держат роутеры SPA (vue-router хранит в нём позицию
    // и прокрутку), и затёртое состояние ломает им «назад».
    #writeHash(id) {
        let url = '#' + id;
        if (location.hash === url) return;

        this.#params.keep_history
            ? history.pushState(history.state, '', url)
            : history.replaceState(history.state, '', url);
    }

    #clearHash() {
        if (!location.hash) return;

        let base = location.pathname + location.search;
        this.#params.keep_history
            ? history.pushState(history.state, '', base)
            : history.replaceState(history.state, '', base);
    }

    #applyHash() {
        let trigger = this.#anchors.get(location.hash.slice(1));

        // Таб из ссылки выбрал не пользователь — доводим до видимости всегда, без reveal.
        if (trigger) this.#act(trigger, true, true);
        else if (this.#params.keep_history && this.#last) {
            this.deactivate(this.#last);
            this.#last = null;
        }
    }

    #transition(role, els, process, final, before, after) {
        let pass = {}, live = el => this.#passes[role].get(el) === pass;

        els.forEach(el => this.#passes[role].set(el, pass));
        els.forEach(before);

        requestAnimationFrame(() => {
            els.filter(live).forEach(el => el.setAttribute('state', process));

            requestAnimationFrame(() => {
                if (!els.some(live)) return;

                let timer = setTimeout(() => {
                    this.#pending.delete(timer);
                    els.forEach(el => {
                        if (!live(el)) return;
                        this.#passes[role].delete(el);
                        el.setAttribute('state', final);
                        after(el);
                    });
                }, this.#params.duration * 1000);
                this.#pending.add(timer);
            });
        });
    }

    // Пересчитать индикатор. Мгновенно (без transition) — при ресайзе, прокрутке и первой
    // расстановке, иначе он отстаёт или выезжает из нуля; анимированно — при смене триггера.
    #indicate(instant = !this.#ready) {
        let el = this.#indicator, t = this.#current;
        if (!el) return;

        instant ||= el.getAttribute('state') != 'active';
        el.setAttribute('state', t ? 'active' : 'inactive');

        // Координаты — от offsetParent индикатора, с его прокруткой: индикатор внутри ленты
        // прокручивается вместе с ней.
        let p = el.offsetParent;
        if (!t || !p || !t.getClientRects().length) return;

        let r = t.getBoundingClientRect(), pr = p.getBoundingClientRect(), transition = el.style.transition;
        if (instant) el.style.transition = 'none';

        Object.entries({
            x: r.left - pr.left - p.clientLeft + p.scrollLeft,
            y: r.top - pr.top - p.clientTop + p.scrollTop,
            width: r.width,
            height: r.height,
        }).forEach(([key, value]) => el.style.setProperty('--indicator-' + key, value + 'px'));

        if (instant) {
            el.offsetWidth;
            el.style.transition = transition;
        }
    }

    // Довести триггер до полной видимости в ближайшей горизонтальной ленте с прокруткой.
    // Только эта лента и только по горизонтали: страница не двигается. scrollLeft — абсолютный,
    // а не scrollBy: при быстрых кликах плавная прокрутка ещё идёт, и приращения накопились бы.
    #reveal(trigger, instant = !this.#ready) {
        // Табы скрыты (закрытая модалка, панель) — размеров нет, доводим при показе.
        if (!trigger.getClientRects().length) {
            this.#deferred = trigger;
            return this.#observe();
        }

        let box = trigger.parentElement, css;
        while (box && !(box.scrollWidth > box.clientWidth && /auto|scroll/.test((css = getComputedStyle(box)).overflowX)))
            box = box.parentElement;
        if (!box) return;

        let r = trigger.getBoundingClientRect(),
            start = box.getBoundingClientRect().left + box.clientLeft,
            left  = start + (parseFloat(css.scrollPaddingLeft) || 0),
            right = start + box.clientWidth - (parseFloat(css.scrollPaddingRight) || 0),
            rtl = css.direction == 'rtl';

        // Шире ленты — к начальному краю (в RTL — к правому).
        let delta = r.width > right - left ? (rtl ? r.right - right : r.left - left)
                  : r.left < left ? r.left - left
                  : r.right > right ? r.right - right : 0;
        if (Math.abs(delta) < 1) return;

        // scroll-snap: лента прилипла бы к ближайшей точке, и таб снова ушёл бы за край.
        // Берём ближайшую к текущему положению точку, где таб виден целиком.
        if (/^(x|inline|both)/.test(css.scrollSnapType)) {
            let max = box.scrollWidth - box.clientWidth, now = box.scrollLeft, best = null;
            for (let el of box.querySelectorAll('*')) {
                let align = getComputedStyle(el).scrollSnapAlign.split(' ').at(-1);
                if (align == 'none') continue;
                if (rtl && align != 'center') align = align == 'start' ? 'end' : 'start';

                let e = el.getBoundingClientRect(),
                    d = align == 'start' ? e.left - left : align == 'end' ? e.right - right : (e.left + e.right - left - right) / 2;
                // Точка за пределом прокрутки прижимается к краю (в RTL scrollLeft от -max до 0).
                d = Math.min(Math.max(now + d, rtl ? -max : 0), rtl ? 0 : max) - now;

                if (r.left - d >= left - 0.5 && r.right - d <= right + 0.5 && (best === null || Math.abs(d) < Math.abs(best)))
                    best = d;
            }
            delta = best ?? delta;
        }

        let behavior = box.style.scrollBehavior;
        if (instant) box.style.scrollBehavior = 'auto';
        box.scrollLeft += delta;
        if (instant) box.style.scrollBehavior = behavior;
    }

    #observe() {
        if (this.#resize || typeof ResizeObserver == 'undefined') return;

        this.#resize = new ResizeObserver(() => {
            let t = this.#deferred;
            if (t?.getClientRects().length) {
                this.#deferred = null;
                this.#reveal(t, true);
            }
            this.#indicate(true);
        });

        // Контейнер индикатора: ширина ленты меняется, а позиции табов (по центру) — вслед за ней.
        [...this.#triggers, this.#indicator?.parentElement].forEach(el => el && this.#resize.observe(el));
    }

    // force — сосед по группе уступает место: взаимоисключение важнее allow_interrupt.
    #act(trigger, on, reveal = false, force = false) {
        let state = this.#phase(trigger), others = this.#params.group
            ? this.#triggers.filter(t => t !== trigger && this.#on(t)) : [];

        // Вернуться на вкладку, которую только что сменили другой, можно и во время её закрытия.
        let ai = this.#params.allow_interrupt || force || on && others.length > 0;

        if (!(on ? state == 'inactive' || ai && state == 'deactivating'
                 : state == 'active'   || ai && state == 'activating')) return;

        let verb = on ? 'activate' : 'deactivate',
            process = on ? 'activating' : 'deactivating',
            final   = on ? 'active'     : 'inactive',
            targets = this.#targets(trigger);

        this.#goals.set(trigger, process);

        // Индикатор переезжает сразу, вместе с activating. Выключили тот, за кем он шёл, —
        // к оставшемуся активному или гаснет (state="inactive").
        let moved = on || trigger === this.#current;
        if (on) this.#current = trigger;
        else if (moved)
            this.#current = this.#triggers.filter(t => t !== trigger && this.#on(t)).at(-1) ?? null;

        this.#aria(trigger, on);

        if (on) others.forEach(t => this.#act(t, false, false, true));
        this.#rove();

        if (moved) this.#indicate();
        if (on && reveal) this.#reveal(trigger);

        let id = this.#anchorId(trigger);
        if (id) {
            if (on) { this.#writeHash(id); this.#last = trigger; }
            else if (location.hash.slice(1) === id) { this.#clearHash(); this.#last = null; }
        }

        this.#transition('trigger', [trigger], process, final,
            el => this[`before_${verb}`](el, targets),
            el => (this.#goals.delete(el), this[`on_${verb}`](el, targets)));

        this.#transition('target', targets, process, final,
            el => this[`before_${verb}d`](el, trigger), el => this[`on_${verb}d`](el, trigger));
    }

    // Клик и вызов из кода доводят таб до видимости по reveal; при hover — никогда:
    // наведение на крайний пункт прокрутило бы меню под курсором.
    get #revealing() { return this.#params.reveal && this.#params.action != 'hover'; }

    toggle(el) {
        elements(el).forEach(t => {
            let on = !this.#on(t);
            if (on || this.#params.group != 'radio') this.#act(t, on, this.#revealing);
        });
    }

    activate(el)   { elements(el).forEach(t => this.#act(t, true, this.#revealing)); }
    deactivate(el) { elements(el).forEach(t => this.#act(t, false)); }
}
