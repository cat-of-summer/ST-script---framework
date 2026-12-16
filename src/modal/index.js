import { closestInPath, disown, element, elements, find, own, ready } from '../_traits/hasInstanceSymbol.js';
import { deepMerge } from '../_traits/merge.js';

export default class Modal {
    modal;
    overlay;
    area;
    container;
    content;

    #params = {};
    #methods = {};
    #state = 'hidden';
    #pending_show = null;
    // hide(), пришедший до конца анимации открытия: выполняется сразу после shown.
    #pending_hide = null;
    // open(): промисы текущего показа и ждущие отложенного show().
    #resolvers = [];
    #waiting = [];
    #result = null;
    #return_to = null;
    // Клик по ссылке на раздел, закрывший окно: к разделу страница прокручивается после закрытия.
    #anchor = null;
    // Куда идёт окно. Меняется синхронно, а state — только в requestAnimationFrame,
    // поэтому show() сразу после hide() видит закрытие по #target.
    #target = 'hidden';
    // destroy(): подписки окна, таймеры и блокировка прокрутки из замыкания конструктора,
    // место контента в документе до переноса в окно.
    #abort = new AbortController();
    #teardown = null;
    #home = null;
    #destroyed = false;
    // Триггеры с обработчиком клика: refresh() не привязывает их второй раз.
    #triggers = new WeakSet();

    static find = find;

    // Дождаться экземпляра на элементе: Promise, который разрешится, когда Modal возьмёт элемент.
    static ready = (target, options) => ready(target, Modal, options);

    // Открытые окна в порядке открытия: Esc закрывает только верхнее.
    static #open = [];
    static #keys_bound = false;

    static #bind_keys() {
        if (Modal.#keys_bound) return;
        Modal.#keys_bound = true;
        document.addEventListener('keydown', e => {
            let esc = e.code === 'Escape' || e.keyCode === 27;
            if (!esc && e.key !== 'Tab') return;
            // Неблокирующие окна (уведомления) не перекрывают клавиши окну под ними.
            let top = Modal.#open.filter(modal => modal.params.blocking).at(-1);
            if (!esc) top?.#trapTab(e);
            else if (top?.params.close_by_esc) top.hide(e);
        });
    }

    static #FOCUSABLE = 'a[href], area[href], button, input, select, textarea, summary, iframe, [tabindex], [contenteditable]:not([contenteditable="false"])';

    get state() {return this.#state;}
    get params() {return this.#params;}

    // Показать окно и дождаться результата: промис разрешается значением из hide(value)
    // после полного закрытия. Закрытие по Esc, оверлею или [action="close"] даёт null.
    open(data = null) {
        return new Promise(resolve => {
            (this.#target == 'shown' ? this.#resolvers : this.#waiting).push(resolve);
            this.show(data);
        });
    }

    #emit(name, data) {
        this.content?.dispatchEvent(new CustomEvent(`modal:${name}`, { bubbles: true, detail: { modal: this, data } }));
    }

    clone(params) {
        let content = this.content.cloneNode(true);
        content.id = params.id ?? (content.id || 'modal').replace(/#+$/, '') + (params.suffix ?? '_copy');

        // Параметры исходного экземпляра, поверх — переданные: обычные объекты сливаются вглубь,
        // массивы, элементы и хуки заменяются, undefined не перебивает (см. _traits/merge.js).
        return new Modal(deepMerge(this.#params, this.#methods, { content }, params, { parent: this }));
    }

    constructor(params) {
        params = {
            zIndex: 1000,
            duration: 0,

            container: 'body',

            overlay: true,
            overlay_shading: 0.5,
            overlay_blur: '5px',
            overlay_scroll_lock: true,

            content: `<div></div>`,
            location: 'center center',
            fluid: false,
            trigger: null,

            close_by_overlay: true,
            close_by_esc: true,
            // После закрытия вернуть фокус элементу, который был активен до показа.
            return_focus: true,
            // Фокус входит в окно при показе, Tab не выходит на страницу под ним.
            // null — только у контента с aria-modal="true".
            trap_focus: null,
            // false — окно не перекрывает страницу (уведомления): клики мимо контейнера
            // уходят на страницу, прокрутка не блокируется, Esc его пропускает.
            blocking: true,
            auto_close: -1,
         
            allow_interrupt: false,

            before_show: () => {},
            on_show: () => {},
            before_hide: () => {},
            on_hide: () => {},
            before_init: () => {},
            on_init: () => {},

            ...params
        };

        // Таймеры раздельные: общий хэндл перезаписывался, и clearTimeout гасил не тот.
        // pass_timer - конец анимации, auto_timer - auto_close, unlock_timer - снятие блокировки прокрутки.
        let pass_timer, auto_timer, unlock_timer;
        // Поколение прохода toggle(): кадры и таймер прерванного прохода видят, что устарели, и выходят.
        let pass = 0;
        let body_inline_styles;
        let default_scroll_behavior;
        let locked = false;

        for (let [key, value] of Object.entries(params))
            if (typeof value == "function" && key != 'trigger') {
                this[key] = value.bind(this);

                this.#methods[key] = value;
            } else
                this.#params[key] = value;
        
        this.before_init(this.#params);

        this.modal = document.createElement('modal');
        own(this.modal, this);

        Object.assign(this.modal.style, {
            position: 'fixed',
            top: '0',
            left: '0',
            right: '0',
            bottom: '0',
            zIndex: this.#params.zIndex,
            transition: 'var(--modal-transition, all var(--modal-duration))',
            pointerEvents: 'none',
            display: 'none',
            overflow: 'hidden',
        });
        this.modal.style.setProperty('--modal-duration', `${this.#params.duration}s`);
        
        this.modal.setAttribute('state', 'hidden');

        try {
            element(this.#params.container).append(this.modal);
        } catch {
            throw new Error("Неудачная попытка вставить модальное окно в указанный контейнер");
        }

        if (this.#params.overlay) {
            this.overlay = document.createElement('modal-overlay');
            own(this.overlay, this);

            Object.assign(this.overlay.style, {
                position: 'absolute',
                top: '0',
                left: '0',
                right: '0',
                bottom: '0',
                backgroundColor: `var(--modal-overlay-color, rgba(0, 0, 0, ${this.#params.overlay_shading}))`,
                backdropFilter: `var(--modal-overlay-filter, blur(${this.#params.overlay_blur}))`,
                zIndex: ++this.#params.zIndex,
                transition: 'var(--modal-overlay-transition, inherit)',
            });

            this.modal.append(this.overlay);
        }

        let loc = (this.#params.location || '').toLowerCase().split(/\s+/);

        this.area = document.createElement('modal-area');
        own(this.area, this);

        Object.assign(this.area.style, {
            position: 'absolute',
            top: '0',
            left: '0',
            right: '0',
            bottom: '0',
            overflowY: this.#params.blocking ? 'auto' : 'visible',
            overflowX: this.#params.blocking ? 'clip' : 'visible',
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: loc.includes('left') ? 'flex-start' : loc.includes('right') ? 'flex-end' : 'center',
            zIndex: ++this.#params.zIndex,
            pointerEvents: this.#params.blocking ? 'all' : 'none',
            transition: 'var(--modal-area-transition, inherit)'
        });

        this.modal.append(this.area);

        const signal = this.#abort.signal;

        if (this.#params.close_by_overlay)
            this.area.addEventListener('click', (e) => {
                // composedPath, а не e.target: перерисовка могла вынуть цель из контейнера до всплытия.
                if (!e.composedPath().includes(this.container)) this.hide(e);
            }, { signal });

        this.container = document.createElement('modal-container');
        own(this.container, this);

        Object.assign(this.container.style, {
            position: 'relative',
            flexShrink: '0',
            width: this.#params.fluid ? '100%' : 'max-content',
            height: 'max-content',
            maxWidth: this.#params.fluid ? 'none' : '100vw',
            zIndex: ++this.#params.zIndex,
            transition: 'var(--modal-container-transition, inherit)',
            pointerEvents: 'all',
            marginTop:    loc.includes('top')    ? '0' : 'auto',
            marginBottom: loc.includes('bottom') ? '0' : 'auto',
            marginLeft:   loc.includes('left')   ? '0' : 'auto',
            marginRight:  loc.includes('right')  ? '0' : 'auto',
        });

        this.area.append(this.container);

        try {
            this.content = element(this.#params.content) ??
                (new DOMParser()).parseFromString(this.#params.content, 'text/html').body.firstElementChild;
        } catch {
            throw new Error("Неудачная попытка вставить переданный контент в модальное окно");
        }

        // Контент из документа destroy() вернёт на прежнее место.
        if (this.content.parentNode)
            this.#home = {
                parent: this.content.parentNode,
                next: this.content.nextSibling,
                transition: this.content.style.transition,
            };

        this.container.append(this.content);
        own(this.content, this);
        this.content.style.transition = 'var(--modal-content-transition, inherit)';

        // Делегирование: кнопки, появившиеся или пересозданные позже (App, innerHTML), тоже работают.
        this.content.addEventListener('click', e => {
            if (!closestInPath(e, '[action="close"]', this.content)) return;
            // Переход по якорю случится, пока body зафиксирован, и возврат прокрутки его отменит.
            this.#anchor = { event: e, link: closestInPath(e, 'a[href]', this.content) };
            this.hide();
        }, { signal });

        let toggle = (params) => {
            let id = ++pass;

            params.before_func(params.data);
            this.#emit(params.hide ? 'hide' : 'show', params.data);

            clearTimeout(pass_timer);

            this.modal.style.display = 'flex';

            requestAnimationFrame(() => {
                if (id !== pass) return;
                this.#state = params.process;
                this.modal.setAttribute('state', this.#state);
                if (!params.hide) this.#enterFocus();

                requestAnimationFrame(() => {
                    if (id !== pass) return;
                    pass_timer = setTimeout(() => {
                        if (id !== pass) return;
                        this.#state = params.final;
                        this.modal.setAttribute('state', this.#state);

                        if (params.hide) this.modal.style.display = 'none';

                        params.after_func(params.data);
                        this.#emit(params.final, params.data);

                        if (params.hide) {
                            this.#restoreFocus();
                            let result = this.#result;
                            this.#result = null;
                            this.#resolvers.splice(0).forEach(resolve => resolve(result));
                        }

                        // show(), пришедший во время hiding, выполняется после полного закрытия.
                        if (params.hide && this.#pending_show) {
                            let pending = this.#pending_show;
                            this.#pending_show = null;
                            this.show(pending.data);
                        }

                        // hide(), пришедший во время showing, выполняется после полного открытия.
                        if (!params.hide && this.#pending_hide) {
                            let pending = this.#pending_hide;
                            this.#pending_hide = null;
                            this.hide(pending.data);
                        }

                    }, this.#params.duration * 1000);
                });
            });

        }

        this.show = (data = null) => {
            // Побеждает последний вызов: show() отменяет отложенный hide(), окно остаётся открытым.
            this.#pending_hide = null;

            if (this.#target == 'hidden' && this.#state != 'hidden' && !this.#params.allow_interrupt) {
                this.#pending_show = { data };
                return;
            }

            if (
                this.#state == 'hidden' ||
                (this.#params.allow_interrupt && this.#state == 'hiding')
            ) {
                Modal.#open = Modal.#open.filter(modal => modal !== this);
                Modal.#open.push(this);
                this.#target = 'shown';
                this.#anchor = null;
                // Прерванное закрытие не должно снять блокировку прокрутки у снова открытого окна.
                clearTimeout(unlock_timer);
                this.#resolvers.push(...this.#waiting.splice(0));

                // Фокус запоминается только при показе с нуля, не при прерванном закрытии.
                if (this.#state == 'hidden') {
                    let active = document.activeElement;
                    this.#return_to = active && active !== document.body && !this.modal.contains(active) ? active : null;
                }

                toggle({
                    before_func: this.before_show,
                    after_func: this.on_show,
                    process: 'showing',
                    final: 'shown',
                    hide: false,
                    data
                });

                // Уже заблокировано (show() прервал закрытие) — второй раз не снимаем стили:
                // запомнились бы зафиксированные, и прокрутка не вернулась бы.
                if (this.#params.overlay_scroll_lock && this.overlay && this.#params.blocking && !locked) {
                    locked = true;
                    default_scroll_behavior = document.documentElement.style.scrollBehavior;

                    body_inline_styles = document.body.style;
                    body_inline_styles = {
                        position: body_inline_styles.position,
                        top: body_inline_styles.top,
                        left: body_inline_styles.left,
                        right: body_inline_styles.right,
                        width: body_inline_styles.width,
                        scroll_Y: window.scrollY || document.documentElement.scrollTop,
                        scroll_X: window.scrollX || document.documentElement.scrollLeft
                    };

                    document.documentElement.style.scrollBehavior = 'unset';
                    Object.assign(document.body.style, {
                        position: 'fixed',
                        width: 'auto',
                        top: `-${body_inline_styles.scroll_Y}px`,
                        left: `-${body_inline_styles.scroll_X}px`,
                        right: `${body_inline_styles.scroll_X}px`,
                    });
                }

                if (this.#params.auto_close > 0) {
                    clearTimeout(auto_timer);

                    auto_timer = setTimeout(() => {
                        this.hide();
                    }, this.#params.auto_close * 1000);
                }
            }
        };

        this.hide = (data = null) => {
            // Отложенный show() отменён: ждущие его open() получают null.
            if (this.#pending_show)
                this.#waiting.splice(0).forEach(resolve => resolve(null));
            this.#pending_show = null;

            // Окно ещё открывается (до первого кадра state остаётся прежним, затем showing):
            // закрытие откладывается до shown, а не теряется. С allow_interrupt showing прерывается сразу.
            if (
                this.#target == 'shown' &&
                this.#state != 'shown' &&
                !(this.#params.allow_interrupt && this.#state == 'showing')
            ) {
                this.#pending_hide = { data };
                return;
            }

            if (
                this.#state == 'shown' ||
                (this.#params.allow_interrupt && this.#state == 'showing')
            ) {
                Modal.#open = Modal.#open.filter(modal => modal !== this);
                this.#target = 'hidden';
                this.#pending_hide = null;
                // Таймер auto_close от этого показа не должен закрыть следующий.
                clearTimeout(auto_timer);
                // Esc и клик по оверлею передают событие — это не результат.
                this.#result = data instanceof Event ? null : data;

                toggle({
                    before_func: this.before_hide,
                    after_func: this.on_hide,
                    process: 'hiding',
                    final: 'hidden',
                    hide: true,
                    data
                });

                clearTimeout(unlock_timer);

                unlock_timer = setTimeout(unlock, this.#params.duration * 1000);
            }
        };

        // Снять блокировку прокрутки: вернуть стили body и позицию страницы.
        let unlock = () => {
            if (!locked) return;
            locked = false;

            if (body_inline_styles) {
                Object.assign(document.body.style, body_inline_styles);
                window.scrollTo(body_inline_styles.scroll_X, body_inline_styles.scroll_Y);
            }

            if (default_scroll_behavior != null)
                document.documentElement.style.scrollBehavior = default_scroll_behavior;

            this.#toAnchor();
        };

        this.#teardown = () => {
            pass++;
            clearTimeout(pass_timer);
            clearTimeout(auto_timer);
            clearTimeout(unlock_timer);
            unlock();
        };

        Modal.#bind_keys();

        this.refresh();

        this.on_init(this.#params);
    }

    // Привязать триггеры, появившиеся после создания окна: их перерисовал App, Vue и т. п.
    // Селектор и функция пересчитываются заново; ушедшие из DOM отпадают сами вместе с узлами.
    refresh() {
        for (let trigger of elements(this.#params.trigger)) {
            if (this.#triggers.has(trigger)) continue;
            this.#triggers.add(trigger);
            trigger.addEventListener('click', () => this.show(trigger), { signal: this.#abort.signal });
        }
        return this;
    }

    // Разобрать окно: снять обработчики и таймеры, вернуть прокрутку страницы, если окно её
    // заблокировало, контент — на место в документе, откуда его взяли; разметку окна убрать.
    // Ждущие open() получают null. Нужен, когда контент живёт меньше страницы: компонент
    // SPA, который уходит со сменой маршрута.
    destroy() {
        if (this.#destroyed) return;
        this.#destroyed = true;

        this.#abort.abort();
        this.#teardown?.();
        Modal.#open = Modal.#open.filter(modal => modal !== this);
        this.#pending_show = null;
        this.#pending_hide = null;
        [...this.#resolvers.splice(0), ...this.#waiting.splice(0)].forEach(resolve => resolve(null));

        disown(this.content, this);
        if (this.#home) {
            this.content.style.transition = this.#home.transition;
            let { parent, next } = this.#home;
            parent.insertBefore(this.content, next?.parentNode === parent ? next : null);
        }

        this.modal.remove();
    }

    // Прокрутить к разделу, на который вела ссылка, закрывшая окно. Отменённый клик (переход
    // ведёт роутер проекта) и ссылки на другие страницы не трогаются.
    #toAnchor() {
        let { event, link } = this.#anchor ?? {};
        this.#anchor = null;
        if (!link?.hash || event.defaultPrevented || link.target && link.target != '_self') return;
        if (link.href.split('#')[0] != location.href.split('#')[0]) return;

        let id = link.hash.slice(1);
        try { id = decodeURIComponent(id); } catch {}
        document.getElementById(id)?.scrollIntoView();
    }

    get #traps() {
        return this.#params.trap_focus ?? this.content.getAttribute('aria-modal') == 'true';
    }

    // Фокус — на [autofocus], а без него на само окно: скринридер читает его название.
    #enterFocus() {
        if (!this.#traps || this.content.contains(document.activeElement)) return;

        if (!this.content.hasAttribute('tabindex')) this.content.tabIndex = -1;
        (this.content.querySelector('[autofocus]') ?? this.content).focus({ preventScroll: true });
    }

    #trapTab(e) {
        if (!this.#traps || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;

        let items = [...this.content.querySelectorAll(Modal.#FOCUSABLE)].filter(el => el.tabIndex >= 0
            && !el.matches(':disabled') && el.getClientRects().length && getComputedStyle(el).visibility != 'hidden');
        let active = document.activeElement, edge = e.shiftKey ? items[0] : items.at(-1);
        if (this.content.contains(active) && active !== edge && active !== this.content) return;

        e.preventDefault();
        ((e.shiftKey ? items.at(-1) : items[0]) ?? this.content).focus();
    }

    // Фокус возвращается, только если он остался в окне или ушёл на body: пользователь,
    // успевший перейти в другое место, его не теряет.
    #restoreFocus() {
        let target = this.#return_to;
        this.#return_to = null;
        if (!this.#params.return_focus || !target?.isConnected) return;
        let active = document.activeElement;
        if (active && active !== document.body && !this.modal.contains(active)) return;
        target.focus?.({ preventScroll: true });
    }
}