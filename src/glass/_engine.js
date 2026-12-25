// Жидкое стекло: форма элемента → контур → карта смещений. Чистые функции без DOM.
//
// Контур — { d, rule }: путь SVG в px от левого верхнего угла бокса и правило заливки.
// Карта — картинка для feDisplacementMap: красный канал — сдвиг по X, зелёный — по Y, 128 — без
// сдвига, края шкалы — ±reach px. Синий — маска: 255, где сдвиг есть. Ровно нуля в 8 битах не бывает,
// поэтому вне маски фон берут как есть.

const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
const fixed = n => +n.toFixed(2);

// Части строки по разделителю верхнего уровня: скобки calc() и кавычки не режутся.
export const split = (value, separator = /\s/) => {
    let parts = [], part = '', depth = 0, quote = '';
    for (let char of value) {
        if (quote) { if (char == quote) quote = ''; }
        else if (char == '"' || char == "'") quote = char;
        else if (char == '(') depth++;
        else if (char == ')') depth--;
        if (!depth && !quote && separator.test(char)) { if (part.trim()) parts.push(part.trim()); part = ''; }
        else part += char;
    }
    if (part.trim()) parts.push(part.trim());
    return parts;
};

// Длина из вычисленного стиля → px: px, проценты от base, calc(), min(), max(), clamp().
export const length = (value, base = 0) => {
    let tokens = String(value).match(/[a-z-]+\(|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?(?:px|%)?|[-+*/(),]/gi) ?? [], at = 0;

    let atom = () => {
        let token = tokens[at++] ?? 'x';
        if (token == '-') return -atom();
        if (token == '+') return atom();
        if (!token.endsWith('(')) return token.endsWith('%') ? parseFloat(token) / 100 * base : parseFloat(token);
        let args = [sum()];
        while (tokens[at] == ',') { at++; args.push(sum()); }
        at++;
        switch (token) {
            case 'min(': return Math.min(...args);
            case 'max(': return Math.max(...args);
            case 'clamp(': return Math.max(args[0], Math.min(args[1], args[2]));
            case 'calc(': case '(': return args[0];
        }
        return NaN;
    };
    let product = () => {
        let result = atom();
        while (tokens[at] == '*' || tokens[at] == '/') result = tokens[at++] == '*' ? result * atom() : result / atom();
        return result;
    };
    let sum = () => {
        let result = product();
        while (tokens[at] == '+' || tokens[at] == '-') result = tokens[at++] == '+' ? result + product() : result - product();
        return result;
    };
    return sum();
};

const KEYWORDS = { left: '0%', top: '0%', center: '50%', right: '100%', bottom: '100%' };
const coordinate = (value, base) => length(KEYWORDS[value] ?? value, base);

// Прямоугольник со скруглениями: radii — [rx, ry] от левого верхнего угла по часовой.
// Углы, которым тесно, ужимаются вместе, как в CSS.
export const rect_path = (width, height, radii, x = 0, y = 0) => {
    let [a, b, c, d] = radii;
    let k = Math.min(1, ...[
        [width, a[0] + b[0]], [width, c[0] + d[0]], [height, a[1] + d[1]], [height, b[1] + c[1]],
    ].map(([side, taken]) => taken > side ? side / taken : 1));
    [a, b, c, d] = radii.map(([rx, ry]) => rx > 0 && ry > 0 ? [rx * k, ry * k] : [0, 0]);
    let arc = ([rx, ry], ex, ey) => rx ? `A${fixed(rx)} ${fixed(ry)} 0 0 1 ${fixed(ex)} ${fixed(ey)}` : '';
    let [r, m] = [x + width, y + height];
    return `M${fixed(x + a[0])} ${fixed(y)}H${fixed(r - b[0])}${arc(b, r, y + b[1])}V${fixed(m - c[1])}${arc(c, r - c[0], m)}`
        + `H${fixed(x + d[0])}${arc(d, x, m - d[1])}V${fixed(y + a[1])}${arc(a, x + a[0], y)}Z`;
};

const ellipse_path = (cx, cy, rx, ry) =>
    `M${fixed(cx - rx)} ${fixed(cy)}A${fixed(rx)} ${fixed(ry)} 0 1 1 ${fixed(cx + rx)} ${fixed(cy)}A${fixed(rx)} ${fixed(ry)} 0 1 1 ${fixed(cx - rx)} ${fixed(cy)}Z`;

// Один, два, три или четыре значения → четыре стороны, как в margin.
const four = ([a, b = a, c = a, d = b]) => [a, b, c, d];

// "10px 20px / 5px" → четыре пары [rx, ry].
export const radii_of = (value, width, height) => {
    let [h, v] = split(value, /\//);
    let x = four(split(h ?? '0')), y = four(split(v ?? h ?? '0'));
    return x.map((rx, i) => [length(rx, width) || 0, length(y[i], height) || 0]);
};

// Масштаб и сдвиг пути, команды любые, в том числе относительные. Дуги — без поворота или
// при равном масштабе по осям.
export const move_path = (d, sx, sy, x = 0, y = 0) => {
    let first = true;
    return d.replace(/([MLHVCSQTAZ])([^MLHVCSQTAZ]*)/gi, (_, command, rest) => {
        let upper = command.toUpperCase();
        let relative = command != upper && !first;
        if (upper == 'A') {
            // Флаги дуги пишут слитно: "0 015 5".
            let out = [];
            for (let [, rx, ry, turn, large, sweep, ex, ey] of rest.matchAll(ARC))
                out.push(fixed(rx * sx), fixed(ry * sy), +turn, large, sweep, fixed(ex * sx + (relative ? 0 : x)), fixed(ey * sy + (relative ? 0 : y)));
            return command + out.join(' ');
        }
        let numbers = (rest.match(NUMBER) ?? []).map(Number);
        let result = numbers.map((n, i) => {
            let vertical = upper == 'V' || upper != 'H' && i % 2;
            // Первая m пути абсолютная, следующие за ней пары — относительные.
            let shift = relative || first && command == 'm' && i > 1 ? 0 : vertical ? y : x;
            return fixed(n * (vertical ? sy : sx) + shift);
        }).join(' ');
        first = false;
        return command + result;
    });
};
const N = NUMBER.source, GAP = '[\\s,]*';
const ARC = new RegExp(`(${N})${GAP}(${N})${GAP}(${N})${GAP}([01])${GAP}([01])${GAP}(${N})${GAP}(${N})`, 'gi');

// shape() → путь SVG. Точки "to" — от угла бокса, "by" — от начала команды.
const shape_path = (body, width, height) => {
    let commands = split(body, /,/), x = 0, y = 0, sx = 0, sy = 0, d = '';
    let pair = (words, relative) => {
        let [px, py] = [coordinate(words[0], width), coordinate(words[1], height)];
        return relative ? [x + px, y + py] : [px, py];
    };
    // Контрольная точка: своя система отсчёта — from start | end | origin.
    let control = (words, relative, end) => {
        let from = words[2] == 'from' ? words[3] : relative ? 'start' : 'origin';
        let [px, py] = [coordinate(words[0], width), coordinate(words[1], height)];
        let [ox, oy] = from == 'start' ? [x, y] : from == 'end' ? end : [0, 0];
        return [px + ox, py + oy];
    };
    let print = points => points.flat().map(fixed).join(' ');

    for (let command of commands) {
        let words = split(command), name = words.shift();
        if (name == 'close') { d += 'Z'; [x, y] = [sx, sy]; continue; }
        if (name == 'evenodd' || name == 'nonzero') name = words.shift();
        if (name == 'from') { [x, y] = [sx, sy] = pair(words); d += `M${print([[x, y]])}`; continue; }

        let relative = words.shift() == 'by', end;
        if (name == 'hline') { x = coordinate(words[0], width) + (relative ? x : 0); d += `H${fixed(x)}`; continue; }
        if (name == 'vline') { y = coordinate(words[0], height) + (relative ? y : 0); d += `V${fixed(y)}`; continue; }

        end = pair(words, relative);
        let tail = words.slice(2);
        switch (name) {
            case 'move': d += `M${print([end])}`; [sx, sy] = end; break;
            case 'line': d += `L${print([end])}`; break;
            case 'curve': case 'smooth': {
                let slash = tail.indexOf('/'), smooth = name == 'smooth';
                let points = tail.length < 2 ? [] : [tail.slice(1, slash < 0 ? undefined : slash), ...slash < 0 ? [] : [tail.slice(slash + 1)]]
                    .map(point => control(point, relative, end));
                d += (smooth ? 'TS' : 'LQC')[points.length] + print([...points, end]);
                break;
            }
            case 'arc': {
                let of = tail.indexOf('of'), turn = tail.indexOf('rotate');
                // Процент радиуса дуги — от диагонали бокса, делённой на √2.
                let base = Math.hypot(width, height) / Math.SQRT2;
                let rx = length(tail[of + 1], base), ry = /^[-+.\d]|^calc/.test(tail[of + 2] ?? '') ? length(tail[of + 2], base) : rx;
                d += `A${fixed(rx)} ${fixed(ry)} ${turn < 0 ? 0 : parseFloat(tail[turn + 1])} ${+tail.includes('large')} ${+tail.includes('cw')} ${print([end])}`;
                break;
            }
            default: return null;
        }
        [x, y] = end;
    }
    return d;
};

// Вычисленный clip-path (кроме url()) → контур в боксе width × height; null — формы нет или она
// незнакома. inset(), rect(), xywh(), circle(), ellipse(), polygon(), path(), shape().
export const parse_clip = (value, width, height) => {
    let [, name, body] = String(value ?? '').match(/([a-z]+)\((.*)\)/is) ?? [];
    if (!name) return null;
    let rule = /^\s*evenodd\b/.test(body) ? 'evenodd' : 'nonzero', d = null;

    switch (name) {
        case 'path':
            d = body.match(/(["'])(.*)\1/s)?.[2] ?? null;
            break;
        case 'polygon': {
            let points = split(body.replace(/^\s*(evenodd|nonzero)\s*,/, ''), /,/).map(point => split(point));
            d = 'M' + points.map(([x, y]) => `${fixed(length(x, width))} ${fixed(length(y, height))}`).join('L') + 'Z';
            break;
        }
        case 'inset': case 'rect': case 'xywh': {
            let [box, round = '0'] = body.split(/\bround\b/);
            let [a, b, c, e] = name == 'xywh' ? split(box) : four(split(box)), x, y, w, h;
            if (name == 'inset') {
                [x, y] = [length(e, width), length(a, height)];
                [w, h] = [width - x - length(b, width), height - y - length(c, height)];
            } else if (name == 'rect') {
                let side = (v, auto, base) => v == 'auto' ? auto : length(v, base);
                [x, y] = [side(e, 0, width), side(a, 0, height)];
                [w, h] = [side(b, width, width) - x, side(c, height, height) - y];
            } else
                [x, y, w, h] = [length(a, width), length(b, height), length(c, width), length(e, height)];
            d = w > 0 && h > 0 ? rect_path(w, h, radii_of(round, width, height), x, y) : null;
            break;
        }
        case 'circle': case 'ellipse': {
            let [size, place = 'center center'] = body.split(/\bat\b/);
            let [px, py = 'center'] = split(place);
            if (px == 'top' || px == 'bottom' || py == 'left' || py == 'right') [px, py] = [py, px];
            let [cx, cy] = [coordinate(px, width), coordinate(py, height)];
            let side = (v, distances, base) => v == 'farthest-side' ? Math.max(...distances) : !v || v == 'closest-side' ? Math.min(...distances) : length(v, base);
            let [dx, dy] = [[Math.abs(cx), Math.abs(width - cx)], [Math.abs(cy), Math.abs(height - cy)]];
            let [r1, r2] = split(size);
            if (name == 'circle') r1 = r2 = side(r1, [...dx, ...dy], Math.hypot(width, height) / Math.SQRT2);
            else [r1, r2] = [side(r1, dx, width), side(r2, dy, height)];
            d = r1 > 0 && r2 > 0 ? ellipse_path(cx, cy, r1, r2) : null;
            break;
        }
        case 'shape':
            d = shape_path(body, width, height);
            break;
    }
    return d && !d.includes('NaN') ? { d, rule } : null;
};

// ---------------------------------------------------------------------------
// Карта смещений
// ---------------------------------------------------------------------------

const FAR = 1e20;

// Квадрат расстояния до ближайшей нулевой ячейки по одной линии (Felzenszwalb, Huttenlocher).
const distance_line = (grid, offset, stride, size, f, v, z) => {
    for (let q = 0; q < size; q++) f[q] = grid[offset + q * stride];
    let k = 0;
    v[0] = 0;
    z[0] = -FAR;
    z[1] = FAR;
    for (let q = 1; q < size; q++) {
        let s;
        do {
            let r = v[k];
            s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2;
        } while (s <= z[k] && --k > -1);
        k++;
        v[k] = q;
        z[k] = s;
        z[k + 1] = FAR;
    }
    k = 0;
    for (let q = 0; q < size; q++) {
        while (z[k + 1] < q) k++;
        grid[offset + q * stride] = f[v[k]] + (q - v[k]) ** 2;
    }
};

const distance_grid = (grid, width, height) => {
    let size = Math.max(width, height);
    let f = new Float64Array(size), z = new Float64Array(size + 1), v = new Uint16Array(size);
    for (let x = 0; x < width; x++) distance_line(grid, x, width, height, f, v, z);
    for (let y = 0; y < height; y++) distance_line(grid, y * width, 1, width, f, v, z);
};

// Расстояние до кромки со знаком, ячейки: внутри фигуры плюс, снаружи минус. pixels — RGBA.
export const signed_distance = (pixels, width, height) => {
    let inside = new Float64Array(width * height), outside = new Float64Array(width * height);
    for (let i = 0; i < inside.length; i++) {
        let a = pixels[i * 4 + 3] / 255;
        inside[i] = a === 1 ? FAR : Math.max(0, a - 0.5) ** 2;
        outside[i] = a === 0 ? FAR : Math.max(0, 0.5 - a) ** 2;
    }
    distance_grid(inside, width, height);
    distance_grid(outside, width, height);
    return Float32Array.from(inside, (d, i) => Math.sqrt(d) - Math.sqrt(outside[i]));
};

// Среднее 5×5: на острых углах и в середине узких мест нормаль меняется плавно.
const smooth = (source, width, height) => {
    let pass = (from, stride, size, lines, line_stride) => {
        let to = new Float32Array(from.length);
        for (let l = 0; l < lines; l++)
            for (let i = 0; i < size; i++) {
                let sum = 0;
                for (let d = -2; d <= 2; d++) sum += from[l * line_stride + Math.min(Math.max(i + d, 0), size - 1) * stride];
                to[l * line_stride + i * stride] = sum / 5;
            }
        return to;
    };
    return pass(pass(source, 1, width, height, width), width, height, width, 1);
};

// Поле расстояний cols × rows с полями margin → пиксели карты без полей. У самой кромки сдвиг полный,
// на ширине bezel (у перекоса — shift_bezel) сходит в ноль. flat — поле из одной колонки, оно уже гладкое.
export const map_pixels = (distance, cols, rows, { margin = 0, grain = 1, flat = false, reach, depth, shift_x, shift_y, shift_bezel, bezel, curve }) => {
    let w = cols - margin * 2, h = rows - margin * 2;
    let field = flat ? distance : smooth(distance, cols, rows);
    let at = (x, y) => field[Math.min(Math.max(y + margin, 0), rows - 1) * cols + Math.min(Math.max(x + margin, 0), cols - 1)];
    let profile = (d, size) => (1 - Math.min(Math.max(d / size, 0), 1)) ** curve;
    let level = shift => Math.round(128 + 127 * Math.min(Math.max(shift / reach, -1), 1));
    let data = new Uint8ClampedArray(w * h * 4);

    for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i += 4) {
            let edge = distance[(y + margin) * cols + x + margin] * grain;
            let bend = profile(edge, bezel), lean = profile(edge, shift_bezel);
            let dx = lean * shift_x, dy = lean * shift_y;
            if (bend) {
                // Нормаль внутрь фигуры: куда расстояние до кромки растёт. Длина до 1.
                dx += bend * depth * (at(x + 1, y) - at(x - 1, y)) / 2;
                dy += bend * depth * (at(x, y + 1) - at(x, y - 1)) / 2;
            }
            let r = level(dx), g = level(dy);
            data[i] = r;
            data[i + 1] = g;
            data[i + 2] = r == 128 && g == 128 ? 0 : 255;
            data[i + 3] = 255;
        }
    return data;
};
