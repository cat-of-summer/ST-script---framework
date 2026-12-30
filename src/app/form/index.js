import Core from '../../core/index.js';
import { deepMerge } from '../../_traits/merge.js';

export default {
    app: 'form',

    action: null,
    method: null,
    headers: null,

    validators: {},
    // Словарь { name | селектор: fn(field) } сливается с прежним через deepMerge (_traits/merge.js),
    // как правила полей в шаблонах: функция по тому же ключу заменяет прежнюю, undefined ничего не
    // меняет, null снимает валидатор с полей ключа.
    validate(new_validators) {
        this.validators = deepMerge(this.validators, new_validators);
    },
    configure(config) {
        const self = this;

        self.addEventListener('setup', () => {
            if (config.validate) self.validate(config.validate);

            if (config.form) {
                for (const [event, handler] of Object.entries(config.form)) {
                    self.addEventListener(`form:${event}`, handler);
                }
            }

            if (config.field) {
                for (const [event, handler] of Object.entries(config.field)) {
                    self.addEventListener(`field:${event}`, handler);
                }
            }
        });

        if (config.setup) {
            self.form
                ? queueMicrotask(config.setup.bind(self))
                : self.addEventListener('rendered', config.setup.bind(self), { once: true });
        }
    },

    setup() {
        this._validators = new WeakMap();
    },
    
    events: {
        rendered: function() {
            const self = this;

            if (!(self._form = self.querySelector('form'))) return console.error('form: <form> not found');

            if (self.form.querySelector('input[type=file]')) self.form.enctype = 'multipart/form-data';

            if (self.action) self.form.action = self.action;
            if (self.method) self.form.method = self.method;

            self.form.app = self;

            self.done(false);

            self.form.addEventListener('input', e => {
                const field = e.target;
                if (!field.name) return;

                if (self._validators.has(field)) field.setCustomValidity('');
                self.clearErrors(field.name);

                self.dispatchEvent('field:input', {
                    field,
                    name: field.name,
                    value: field.type === 'checkbox' ? field.checked : field.value
                }, { bubbles: true });
            });

            self.form.addEventListener('focus', e => {
                const field = e.target;
                if (!field.name) return;

                self.dispatchEvent('field:focus', {
                    field,
                    name: field.name,
                    value: field.type === 'checkbox' ? field.checked : field.value
                }, { bubbles: true });
            }, true);

            self.form.addEventListener('invalid', e => {
                const field = e.target;
                const appEvent = self.dispatchEvent('field:invalid', {
                    field,
                    name:    field.name || field.id || null,
                    value: field.type === 'checkbox' ? field.checked : field.value
                }, { bubbles: true });
                if (!appEvent) e.preventDefault();
            }, true);

            self.form.addEventListener('submit', e => {
                e.preventDefault();
                self._submit();
            });

            self.watch('validators', validators => {
                if (!self.form) return;
                for (const [key, fn] of Object.entries(validators)) {
                    self.fields(key).forEach(field => {
                        if (typeof fn !== 'function') {
                            if (self._validators.delete(field)) field.setCustomValidity('');
                            return;
                        }

                        self._validators.set(field, fn);

                        if (field.__validatorPatched) return;
                        field.__validatorPatched = true;

                        const origCheck  = field.checkValidity.bind(field);
                        const origReport = field.reportValidity.bind(field);

                        field.checkValidity = () => {
                            const validatorFn = self._validators.get(field);
                            if (validatorFn) {
                                const result = validatorFn(field);
                                field.setCustomValidity(result || '');
                            }
                            return origCheck();
                        };

                        field.reportValidity = () => {
                            field.checkValidity();
                            return origReport();
                        };
                    });
                }
            }, { immediate: true });
        }
    },
    get form() {
        return this._form;
    },
    get is_done() {
        return !!this.form?.hidden && !!this.querySelector('[form-done]');
    },
    fields(name = null) {
        if (!name)
            return Array.from(this.form.elements);
        
        let isSelector =
            name.includes(' ') ||
            name.includes('#') ||
            name.includes('.') ||
            name.includes('[') ||
            name.includes('>') ||
            name.includes(':');

        return isSelector
            ? this.form.querySelectorAll(name)
            : this.form.querySelectorAll(`[name="${CSS.escape(name)}"]`);
    },
    field(name) {
        const fields = this.fields(name);
        return fields.length ? fields[0] : null;
    },
    appendField(name, value, options = {}) {
        const { tag = 'input', ...rest } = options;
        let field = this.field(name);

        if (field) {
            Object.assign(field, {
                ...rest,

                value: value
            });

            return;
        }

        field = document.createElement(tag);

        Object.assign(field, {
            type: 'hidden',

            ...rest,

            name: name,
            value: value
        });

        this.form.appendChild(field);
    },
    removeField(name) {
        const field = this.field(name);
        if (!field) return;
        const labelFor = field.id || name;
        const label = this.form.querySelector(`label[for="${labelFor}"]`) || field.closest(`label`);
        if (label) label.remove();
        field.remove();
    },
    resetField(name) {
        const fields = Array.from(this.fields(name));
        if (!fields.length) return;

        const allCheckbox = fields.every(f => f.type === 'checkbox');
        const allRadio    = fields.every(f => f.type === 'radio');
        const allFiles    = fields.every(f => f.type === 'file');

        if (allCheckbox || allRadio) {
            fields.forEach(f => { f.checked = false; });
        } else if (allFiles) {
            fields.forEach(f => { f.value = ''; });
        } else if (fields.length === 1 && fields[0].multiple) {
            Array.from(fields[0].options).forEach(opt => { opt.selected = false; });
        } else {
            fields[0].value = '';
        }
    },
    reset() {
        this.form.reset();
        this.clearErrors();

        this.dispatchEvent('form:reset');
    },
    fill(data) {
        const self = this;

        const fillFile = (field, val) => {
            const assign = (file) => {
                const dt = new DataTransfer();
                dt.items.add(file);
                field.files = dt.files;
            };

            if (val instanceof File) {
                assign(val);
                return;
            }

            if (typeof val === 'string' && val.startsWith('data:')) {
                const [meta, base64] = val.split(',');
                const mime = meta.match(/:(.*?);/)?.[1] || 'application/octet-stream';
                const binary = atob(base64);
                const bytes = new Uint8Array(binary.length);
                for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
                const blob = new Blob([bytes], { type: mime });
                assign(new File([blob], 'file', { type: mime }));
                return;
            }

            if (typeof val === 'string') {
                const filename = val.split('/').pop().split('?')[0] || 'file';
                fetch(val)
                    .then(r => r.blob())
                    .then(blob => assign(new File([blob], filename, { type: blob.type })))
                    .catch(() => {});
            }
        };

        for (const [name, value] of Object.entries(data)) {
            const fields = Array.from(self.fields(name));
            if (!fields.length) continue;

            const allFiles     = fields.every(f => f.type === 'file');
            const allCheckbox  = fields.every(f => f.type === 'checkbox');
            const allRadio     = fields.every(f => f.type === 'radio');

            if (allFiles) {
                const vals = Array.isArray(value) ? value : [value];
                fields.forEach((field, i) => {
                    const val = vals[i] !== undefined ? vals[i] : vals[0];
                    if (val != null) fillFile(field, val);
                });
            } else if (allCheckbox) {
                fields.forEach(cb => {
                    if (typeof value === 'boolean') {
                        cb.checked = value;
                    } else if (Array.isArray(value)) {
                        cb.checked = value.map(String).includes(cb.value);
                    } else {
                        cb.checked = String(cb.value) === String(value);
                    }
                });
            } else if (allRadio) {
                fields.forEach(r => {
                    r.checked = String(r.value) === String(value);
                });
            } else if (fields.length === 1 && fields[0].multiple && Array.isArray(value)) {
                const select = fields[0];
                Array.from(select.options).forEach(opt => {
                    opt.selected = value.map(String).includes(opt.value);
                });
            } else if (Array.isArray(value)) {
                fields.forEach((field, i) => {
                    if (value[i] !== undefined) field.value = value[i];
                });
            } else {
                fields[0].value = value ?? '';
            }
        }
    },
    hide() {
        this.style.display = 'none';
    },
    show() {
        this.style.display = '';
    },
    done(state = true) {
        const slot = this.querySelector('[form-done]');
        if (!slot) return;

        this.form.hidden = state;
        slot.hidden = !state;
    },
    // Ошибки по полям: { имя: текст | [тексты] }, ключ '' - общая ошибка формы. Текст - в слот
    // [form-error="имя"], без своего слота - в общий [form-error]; полям - aria-invalid, фокус - первому.
    // Имя вложенного поля - и "tags.0", и "tags[0]". Возвращает имена, для которых поля в форме нет.
    showErrors(errors) {
        const self = this;
        self.clearErrors();

        const slots = self._errorSlots();
        const common = [], unknown = [], invalid = [];

        for (const [name, value] of Object.entries(errors ?? {})) {
            const text = [value].flat(Infinity).filter(v => v != null && v !== '').join('\n');
            if (!text) continue;

            const fields = name ? self._errorFields(name) : [];
            const slot = name && slots.find(el => self._errorKey(el.getAttribute('form-error')) === self._errorKey(fields[0]?.name ?? name));

            if (name && !fields.length) unknown.push(name);

            fields.forEach(field => {
                field.setAttribute('aria-invalid', 'true');
                if (slot?.id && !field.hasAttribute('aria-describedby')) {
                    field.setAttribute('aria-describedby', slot.id);
                    field.__errorDescribed = true;
                }
            });
            invalid.push(...fields);

            if (slot) {
                slot.textContent = slot.hidden || !slot.textContent ? text : slot.textContent + '\n' + text;
                slot.hidden = false;
            } else
                common.push(text);
        }

        const slot = slots.find(el => !el.getAttribute('form-error'));
        if (slot && common.length) {
            slot.textContent = common.join('\n');
            slot.hidden = false;
        }

        const elements = self.fields();
        invalid.filter(field => field.type !== 'hidden' && !field.disabled)
            .sort((a, b) => elements.indexOf(a) - elements.indexOf(b))[0]?.focus();

        return unknown;
    },
    // Снять ошибки поля и общую ошибку формы; без имени - все.
    clearErrors(name = null) {
        const self = this;
        if (!self.form) return;

        const key = name === null ? null : self._errorKey(name);

        self.fields().forEach(field => {
            if (!field.hasAttribute('aria-invalid') || key !== null && self._errorKey(field.name) !== key) return;
            field.removeAttribute('aria-invalid');
            if (field.__errorDescribed) {
                field.removeAttribute('aria-describedby');
                delete field.__errorDescribed;
            }
        });

        self._errorSlots().forEach(slot => {
            const own = slot.getAttribute('form-error');
            if (key !== null && own && self._errorKey(own) !== key) return;
            slot.textContent = '';
            slot.hidden = true;
        });
    },
    _errorSlots() {
        return Array.from(this.querySelectorAll('[form-error]'));
    },
    // tags.0, tags[0] → "tags.0"; tags[] → "tags"
    _errorKey(name) {
        return String(name ?? '').replace(/\[\]$/, '').replace(/\[([^\]]*)\]/g, '.$1');
    },
    // Поля ошибки: точное имя, затем список целиком (ошибка "tags.0" у полей tags[]).
    _errorFields(name) {
        const all = this.fields().filter(field => field.name);
        for (let key = this._errorKey(name); key; key = key.includes('.') ? key.slice(0, key.lastIndexOf('.')) : '') {
            const found = all.filter(field => this._errorKey(field.name) === key);
            if (found.length) return found;
        }
        return [];
    },
    _submit() {
        const self = this;
        const form = self.form;
        const fields = self.fields();

        self.clearErrors();

        fields.forEach(field => {
            if (self._validators.has(field)) field.setCustomValidity('');
        });

        fields.forEach(field => {
            if (!self._validators.has(field)) return;
            const result = self._validators.get(field)(field);
            field.setCustomValidity(result || '');
        });

        const errors = {};
        fields.forEach(field => {
            if (!field.validity.valid) {
                const key = field.name || field.id || null;
                if (key) errors[key] = field.validationMessage;
            }
        });

        if (Object.keys(errors).length) {
            const ev = self.dispatchEvent('form:invalid', { errors }, { bubbles: true });
            // Свои слоты [form-error] есть - ошибки в них, иначе - подсказка браузера.
            if (ev) self._errorSlots().length ? self.showErrors(errors) : form.reportValidity();
            return;
        }

        self._send();
    },
    _send() {
        const self = this;
        const form = self.form;

        const params = {
            url:     self.action || form.getAttribute('action') || window.location.href,
            method:  self.method || form.getAttribute('method') || 'GET',
            headers: self.headers || {},
            data:    new FormData(form),
        };

        self.dispatchEvent('form:before_send', params, { bubbles: true });

        let redirected = false;

        Core.fetch(params)
            .onSend(({ detail }) => {
                self.dispatchEvent('form:send', { detail }, { bubbles: true });
            })
            .onSuccess(({ data, request }) => {
                if (data && typeof data === 'object' && data.redirect) {
                    redirected = true;
                    const ev = self.dispatchEvent('form:redirect', { url: data.redirect, data, request }, { bubbles: true });
                    self.dispatchEvent('form:complete', { data, request }, { bubbles: true });
                    if (ev) window.location.href = data.redirect;
                    return;
                }
                if (self.dispatchEvent('form:success', { data, request }, { bubbles: true })) self.done();
            })
            .onFailed(payload => {
                self.dispatchEvent('form:failed', payload, { bubbles: true });

                const { errors, message } = payload.response ?? {};
                const fields = errors && typeof errors === 'object' && !Array.isArray(errors) ? errors : null;
                if (!fields || !Object.keys(fields).length) return;

                const detail = { errors: { ...fields }, message: message ?? '', status: payload.status, request: payload.request };
                if (self.dispatchEvent('form:errors', detail, { bubbles: true })) self.showErrors(detail.errors);
            })
            .onComplete(({ data, request }) => {
                if (!redirected) self.dispatchEvent('form:complete', { data, request }, { bubbles: true });
            })
            .catch(() => {});          // отказ уже разобран в onFailed
    }
};
