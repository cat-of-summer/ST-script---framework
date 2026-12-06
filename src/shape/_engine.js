// Фигура по пути из Figma → путь под реальный размер элемента. Чистые функции без DOM.
//
// Значение атрибута — "ширина высота | d": размер фрейма в px макета и путь Figma как есть
// (абсолютные M L H V C S Q Z). По умолчанию кривые заменяются отрезком до конечной точки
// (скругления в пару px не нужны клипу); с curves в build кривые C и Q сохраняются — арки,
// «лапки», крупные скругления.
//
// parse возвращает { w, h, points, segs }: points — конечные точки (многоугольник), segs —
// сегменты { c: 'M' | 'L' | 'C' | 'Q', p: [[x, y], …] } с контрольными точками. S приводится к C,
// H и V — к L; вторая и следующие M считаются продолжением контура (L).

export const parse = (value, curves = false) => {
    let [size, d] = String(value ?? '').split('|');
    let [w, h] = (size ?? '').trim().split(/\s+/).map(Number);
    if (!(w > 0 && h > 0) || !d) return null;

    let points = [], segs = [], x = 0, y = 0, ctrl = null;
    let line = (px, py) => {
        segs.push({ c: segs.length ? 'L' : 'M', p: [[px, py]] });
        points.push([x = px, y = py]);
        ctrl = null;
    };

    for (let [, cmd, args] of d.matchAll(/([MLHVZCSQ])([^MLHVZCSQ]*)/gi)) {
        let nums = (args.match(/-?\d*\.?\d+(?:e-?\d+)?/gi) || []).map(Number);
        switch (cmd.toUpperCase()) {
            case 'M':
            case 'L':
                for (let i = 0; i + 1 < nums.length; i += 2) line(nums[i], nums[i + 1]);
                break;
            case 'H':
                for (let n of nums) line(n, y);
                break;
            case 'V':
                for (let n of nums) line(x, n);
                break;
            case 'C':
                for (let i = 0; i + 5 < nums.length; i += 6) {
                    segs.push({ c: 'C', p: [[nums[i], nums[i + 1]], [nums[i + 2], nums[i + 3]], [nums[i + 4], nums[i + 5]]] });
                    ctrl = [nums[i + 2], nums[i + 3]];
                    points.push([x = nums[i + 4], y = nums[i + 5]]);
                }
                break;
            case 'S':
                for (let i = 0; i + 3 < nums.length; i += 4) {
                    let [cx, cy] = ctrl ? [2 * x - ctrl[0], 2 * y - ctrl[1]] : [x, y];
                    segs.push({ c: 'C', p: [[cx, cy], [nums[i], nums[i + 1]], [nums[i + 2], nums[i + 3]]] });
                    ctrl = [nums[i], nums[i + 1]];
                    points.push([x = nums[i + 2], y = nums[i + 3]]);
                }
                break;
            case 'Q':
                for (let i = 0; i + 3 < nums.length; i += 4) {
                    segs.push({ c: 'Q', p: [[nums[i], nums[i + 1]], [nums[i + 2], nums[i + 3]]] });
                    ctrl = null;
                    points.push([x = nums[i + 2], y = nums[i + 3]]);
                }
                break;
        }
    }

    // Контур из одной кривой (арка M…C…Z) годится только с curves: отрезком он вырождается в линию.
    let arc = curves && points.length > 1 && segs.some(({ c }) => c == 'C' || c == 'Q');
    return points.length > 2 || arc ? { w, h, points, segs } : null;
};

// Каждая точка привязывается к ближнему краю: x левее середины фрейма считается от левого
// края, правее — от правого; так же по y. Вырезы сохраняют размер, прямые участки тянутся
// под реальный размер. k — px экрана на px макета (rem / scale): вырезы масштабируются
// вместе с вёрсткой на rem. curves — сохранить кривые C и Q: их контрольные точки привязываются
// к краям так же, как конечные; без curves кривая — отрезок до конечной точки.
export const build = (shape, width, height, k = 1, curves = false) => {
    let at = ([x, y]) => {
        let px = x <= shape.w / 2 ? x * k : width - (shape.w - x) * k;
        let py = y <= shape.h / 2 ? y * k : height - (shape.h - y) * k;
        return `${+px.toFixed(2)} ${+py.toFixed(2)}`;
    };
    if (!curves || !shape.segs) return 'M' + shape.points.map(at).join('L') + 'Z';
    return shape.segs.map(({ c, p }) => c + p.map(at).join(' ')).join('') + 'Z';
};

// Фигура для ширины окна: самый широкий брейкпоинт, чей min не больше width и для которого
// задана своя фигура; иначе — base. variants: { base, md: shape, … }, breakpoints: { md: 768, … }.
export const pick = (variants, breakpoints, width) => {
    let best = variants.base, min = -1;
    for (let [bp, shape] of Object.entries(variants)) {
        let from = breakpoints[bp];
        if (bp == 'base' || !shape || from == null || from > width || from < min) continue;
        best = shape;
        min = from;
    }
    return best;
};
