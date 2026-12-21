// Чистая типографика Typograf: без DOM, на вход — строки.
//
// glue(parts) получает тексты подряд идущих текстовых узлов одного «прогона» (абзац, строка до <br>,
// кусок между пропускаемыми элементами) и возвращает массив той же длины. Части склеиваются в одну
// строку, поэтому «в <b>доме</b>» клеится так же, как «в доме». Правка одна: пробельный промежуток
// между двумя кусками текста заменяется одним неразрывным пробелом. Остальной текст не меняется.
//
// Правила — одни на все части или массив, по набору на часть. Промежуток подчиняется правилам той
// части, в которой он начинается: в «на <b>сайте в разделе</b>» связь «в~разделе» решают правила <b>.

const NBSP = ' ';

export const RULES = {
    words: true,        // предлог, союз, частица — к следующему слову: «в доме»
    particles: true,    // же, ли, бы — к предыдущему слову: «он же»
    numbers: true,      // число — к следующему слову: «2024 год», «10 000»
    dash: true,         // слово — к тире после него: «Москва — столица»
    abbr: true,         // сокращение — к следующему слову: «т. е.», «№ 5», «г. Москва»
    initials: true,     // инициалы — к фамилии: «А. С. Пушкин», «Пушкин А. С.»
    last_word: true,    // последнее слово прогона не остаётся на строке одно
    last_word_min: 0,   // last_word — только в прогонах от стольких слов; 0 — без порога
    max_chain: 14,      // склеенная цепочка не длиннее стольких символов; 0 — без предела
    lines: false,       // \n — конец строки (white-space: pre-line): не клеится и остаётся на месте
    // Выравнивание: переносов не касается, работает только с DOM (index.js, _optical.js)
    optical: false,     // на границе блока - видимый контур крайней буквы, а не её место
    hanging: false,     // кавычки в начале блока висят за краем; строка - свой набор знаков: '«—•'
};

// words, particles и abbr принимают массив: встроенный словарь и слова из него. Любой другой ключ
// с функцией (left, right) — своё правило: true — клеить, false — не клеить, иначе решают остальные.
const dictionaries = new WeakMap();
const added = (rule, word) => {
    if (!Array.isArray(rule)) return false;
    if (!dictionaries.has(rule)) dictionaries.set(rule, new Set(rule.map(w => w.toLowerCase())));
    return dictionaries.get(rule).has(word);
};
const listed = (rule, base, word) => !!rule && (base.has(word) || added(rule, word));

// Решение своих правил: запрет сильнее разрешения
const custom = (left, right, rules) => {
    let verdict;
    for (let key in rules) {
        if (typeof rules[key] != 'function') continue;
        let answer = rules[key](left, right);
        if (answer === false) return false;
        if (answer === true) verdict = true;
    }
    return verdict;
};

const WORDS = new Set([
    'в','во','на','по','с','со','к','ко','у','о','об','обо','за','из','изо','до','от','при',
    'под','подо','над','надо','без','для','про','через','сквозь','между','меж','перед','передо',
    'около','среди','кроме','вокруг','вдоль','против','ради','вместо','внутри','сверху',
    'снизу','возле','напротив','благодаря','согласно','вопреки',
    'и','а','но','да','или','либо','что','чтоб','чтобы','как','если','ибо','хотя','пока',
    'когда','куда','откуда','зачем','почему',
    'ведь','лишь','уж','аж','то','ни','не','ну','вон','вот',
]);

const PARTICLES = new Set(['же', 'ж', 'ли', 'ль', 'бы', 'б']);

const ABBR = new Set([
    'т.', 'тыс.', 'млн', 'млн.', 'млрд', 'млрд.', 'г.', 'гг.', 'ул.', 'пр.', 'пер.', 'кв.',
    'стр.', 'рис.', 'табл.', 'им.', 'см.', 'ок.', 'св.', '№', '§',
]);

const DASHES = new Set(['—', '–', '-']);

// открывающая пунктуация перед словом и закрывающая после
const OPEN = /^[(«„"'“‘\[]+/;
const CLOSE = /[)»"'”’\].,:;!?…]+$/;

const core = chunk => chunk.replace(OPEN, '').replace(CLOSE, '').toLowerCase();
const bare = chunk => chunk.replace(OPEN, '').toLowerCase();

const INITIAL = /^[A-ZА-ЯЁ]\.$/;
const CAPITAL = /^[(«„"'“‘\[]*[A-ZА-ЯЁ]/;

// Промежуток, где разрыва и так нет, оставляется как написал автор: «10&nbsp;000», узкий пробел
const UNBREAKABLE = /^[   ]+$/;

// Склеить ли промежуток между кусками left и right (куски — без пробелов, с пунктуацией)
function joins(left, right, rules) {
    let l = bare(left);

    if (!CLOSE.test(left) && listed(rules.words, WORDS, l)) return true;
    if (listed(rules.particles, PARTICLES, core(right))) return true;
    if (rules.numbers && /\d$/.test(left)) return true;
    if (rules.dash && DASHES.has(right)) return true;
    if (listed(rules.abbr, ABBR, l)) return true;
    if (rules.initials && (INITIAL.test(left) && CAPITAL.test(right)
                           || INITIAL.test(right) && CAPITAL.test(left))) return true;
    return false;
}

// Короткий предлог, союз или частица (до SHORT букв) висит в конце строки заметнее всего: его
// связь со следующим словом max_chain не рвёт — «в~Ростове-на-Дону», «а~прямой». Связь своего слова
// из words и своего правила не рвёт тоже: её задали явно.
const SHORT = 3;

const hard = (left, right, rules) => {
    let l = bare(left);
    return !CLOSE.test(left) && (rules.words && l.length <= SHORT && WORDS.has(l) || added(rules.words, l))
        || custom(left, right, rules) === true;
};

// tail: false — последняя строка прерывается не концом блока, last_word в ней не работает
export function glue(parts, rules = RULES, tail = true) {
    let each = parts.map((_, i) => ({ ...RULES, ...Array.isArray(rules) ? rules[i] : rules }));

    // строки прогона: куски частей [номер части, текст]; \n — граница и ни в один кусок не входит
    let lines = [[]];
    parts.forEach((part, i) => {
        let pieces = each[i].lines ? part.split('\n') : [part];
        pieces.forEach((piece, n) => {
            if (n) lines.push([]);
            lines.at(-1).push([i, piece]);
        });
    });

    let out = parts.map(() => []);
    lines.forEach((line, n) => {
        let glued = glue_line(line.map(([, piece]) => piece), line.map(([i]) => each[i]), tail || n < lines.length - 1);
        line.forEach(([i], k) => out[i].push(glued[k]));
    });
    return out.map(pieces => pieces.join('\n'));
}

// Одна строка. rules — массив по частям, уже с умолчаниями
function glue_line(parts, rules, ends) {
    let source = parts.join('');
    let tokens = [...source.matchAll(/\s+|\S+/g)];
    // по кодовым единицам UTF-16, как индексы matchAll: пробелы все в BMP, суррогаты не задеваются
    let out = source.split('');

    // индексы кусков текста среди токенов
    let words = [];
    tokens.forEach((t, i) => { if (!/^\s/.test(t[0])) words.push(i); });

    // join[w] — судьба промежутка перед куском w: true — клеить, false — нет, 'kept' — уже неразрывный
    let word = w => tokens[words[w]][0];
    let last = words.length - 1;

    // at[w] — правила промежутка перед куском w: той части, где он начинается
    let part = 0, end_of_part = parts[0]?.length ?? 0;
    let at = words.map((_, w) => {
        if (!w) return null;
        let { index } = tokens[words[w] - 1];
        while (index >= end_of_part) end_of_part += parts[++part].length;
        return rules[part];
    });

    let tail = ends && last > 0 && at[last].last_word && words.length >= at[last].last_word_min;
    let join = words.map((_, w) => {
        if (!w) return false;
        if (UNBREAKABLE.test(tokens[words[w] - 1][0])) return 'kept';
        return custom(word(w - 1), word(w), at[w]) ?? (tail && w == last || joins(word(w - 1), word(w), at[w]));
    });

    // Последний промежуток склеен только ради last_word: это самая слабая связь
    let weak = () => tail && join[last] === true && !joins(word(last - 1), word(last), at[last])
        && custom(word(last - 1), word(last), at[last]) !== true;

    // Цепочка длиннее max_chain не влезет в узкую колонку. Справа налево: отпускается самая
    // дальняя связь, ближние («над~городом») остаются. Авторские неразрывные — в длине, но не рвутся.
    // Связь короткого предлога (hard) тоже не рвётся: если из-за неё цепочка длиннее предела,
    // отпускаются обычные связи правее, от ближней: «А~когда наступал», а не «А когда~наступал».
    // Раньше всех отпускается связь last_word: «есть характер~— характер», а не «характер —~характер».
    // Нечего отпустить — цепочка остаётся длиннее предела: висящий предлог хуже.
    if (words.length) {
        // длина куска цепочки от слова a до слова b включительно, промежутки по одному символу
        let span = (a, b) => { let n = b - a; for (let k = a; k <= b; k++) n += word(k).length; return n; };

        for (let w = words.length - 1, end = w, chain = word(w).length; w > 0; w--) {
            let next = chain + 1 + word(w - 1).length, limit = at[w].max_chain > 0 ? at[w].max_chain : Infinity;

            if (join[w] === true && next > limit && w < last && end == last && weak()) {
                join[last] = false;
                end = last - 1;
                next = span(w - 1, end);
            }

            if (join[w] === true && next > limit) {
                if (!hard(word(w - 1), word(w), at[w])) join[w] = false;
                else
                    for (let v = w + 1; v <= end && next > limit; v++)
                        if (join[v] === true && !hard(word(v - 1), word(v), at[v])) {
                            join[v] = false;
                            end = v - 1;
                            next = span(w - 1, end);
                        }
            }

            if (join[w]) chain = next;
            else { chain = word(w - 1).length; end = w - 1; }
        }
    }

    // last_word не забирает последнее место переноса: подпись «каждый год» должна уметь сложиться
    // в две строки. Связи по другим правилам («в~доме», «2024~год») остаются.
    if (weak() && join.slice(1, last).every(Boolean))
        join[last] = false;

    join.forEach((glued, w) => {
        if (glued !== true) return;
        // промежуток целиком → один NBSP; символы-хвосты удаляются, длина частей может сократиться
        let gap = tokens[words[w] - 1];
        out[gap.index] = NBSP;
        for (let k = 1; k < gap[0].length; k++) out[gap.index + k] = '';
    });

    // обратно по границам частей
    let from = 0;
    return parts.map(part => out.slice(from, from += part.length).join(''));
}

export const text = (str, rules) => glue([str], rules)[0];
