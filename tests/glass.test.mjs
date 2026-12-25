// Автотесты чистого движка жидкого стекла: node tests/glass.test.mjs
// Ненулевой exit-код при провале. DOM не нужен — движок это src/glass/_engine.js.

import { length, map_pixels, move_path, parse_clip, radii_of, rect_path, signed_distance, split } from '../src/glass/_engine.js';

let failed = 0, passed = 0;

function eq(actual, expected, label) {
    let a = JSON.stringify(actual), e = JSON.stringify(expected);
    if (a === e) { passed++; return; }
    failed++;
    console.error(`FAIL: ${label}\n  ожидалось: ${e}\n  получено:  ${a}`);
}

let d = (value, w = 200, h = 100) => parse_clip(value, w, h)?.d ?? null;

// ---------------------------------------------------------------------------
// Длины
// ---------------------------------------------------------------------------

eq(length('12.5px', 200), 12.5, 'px');
eq(length('25%', 200), 50, 'проценты от базы');
eq(length('calc(100% - 10px)', 200), 190, 'calc');
eq(length('calc(100% + -10px)', 200), 190, 'calc с отрицательным слагаемым');
eq(length('calc((100% - 20px) / 2 * 3)', 200), 270, 'calc: скобки и порядок действий');
eq(length('clamp(1px, calc(50% - 10px), 30px)', 200), 30, 'clamp с вложенным calc');
eq(length('min(10%, 50px)', 200), 20, 'min');
eq(split('calc(1px + 2px) 3px'), ['calc(1px + 2px)', '3px'], 'split не режет скобки');

// ---------------------------------------------------------------------------
// Формы clip-path
// ---------------------------------------------------------------------------

eq(d('none'), null, 'none — формы нет');
eq(d('url("#a")'), null, 'url() разбирает модуль, не движок');
eq(d('path("M 0 0 L 5 5 Z")'), 'M 0 0 L 5 5 Z', 'path как есть');
eq(parse_clip('path(evenodd, "M0 0H5V5Z")', 10, 10), { d: 'M0 0H5V5Z', rule: 'evenodd' }, 'path с правилом заливки');
eq(d('polygon(0px 0px, 100% 0px, calc(100% - 10px) 50%)'), 'M0 0L200 0L190 50Z', 'polygon: проценты и calc');
eq(parse_clip('polygon(evenodd, 0px 0px, 100% 0px, 0px 100%)', 10, 10), { d: 'M0 0L10 0L0 10Z', rule: 'evenodd' }, 'polygon evenodd');
eq(d('inset(10px 20px)'), 'M20 10H180V90H20V10Z', 'inset без скругления');
eq(d('inset(0px round 10px 20px / 5px)'), 'M10 0H180A20 5 0 0 1 200 5V95A10 5 0 0 1 190 100H20A20 5 0 0 1 0 95V5A10 5 0 0 1 10 0Z', 'inset с эллиптическими углами');
eq(d('inset(60px 0px)'), null, 'inset съел весь бокс');
eq(d('rect(10px auto auto 5px)'), 'M5 10H200V100H5V10Z', 'rect с auto');
eq(d('xywh(5px 10px 50% 20px)'), 'M5 10H105V30H5V10Z', 'xywh');
eq(d('circle(at 50% 50%)'), 'M50 50A50 50 0 1 1 150 50A50 50 0 1 1 50 50Z', 'circle: closest-side по умолчанию');
eq(d('ellipse(50% 50%)'), 'M0 50A100 50 0 1 1 200 50A100 50 0 1 1 0 50Z', 'ellipse по центру');
eq(d('shape(from 0px 0px, hline to 100%, vline by 20px, curve to 0px 100% with 50% 50%, close)'),
    'M0 0H200V20Q100 50 0 100Z', 'shape: hline, vline, curve');
eq(d('shape(from 10px 10px, line by 5px 5px, curve by 10px 0px with 1px 1px / 0px 1px from end, arc to 0px 0px of 5px cw)'),
    'M10 10L15 15C16 16 25 16 25 15A5 5 0 0 1 0 0', 'shape: by, свои системы отсчёта точек, arc');
eq(d('superellipse(1)'), null, 'незнакомая функция');

// ---------------------------------------------------------------------------
// Прямоугольник и перенос пути
// ---------------------------------------------------------------------------

eq(rect_path(100, 50, radii_of('999px', 100, 50)), 'M25 0H75A25 25 0 0 1 100 25V25A25 25 0 0 1 75 50H25A25 25 0 0 1 0 25V25A25 25 0 0 1 25 0Z',
    'пилюля: углам тесно — ужимаются вместе');
eq(radii_of('50%', 100, 50), [[50, 25], [50, 25], [50, 25], [50, 25]], 'процент: rx от ширины, ry от высоты');
eq(move_path('M0 0H10V10H0Z', 2, 3, 5, 7), 'M5 7H25V37H5Z', 'абсолютные команды');
eq(move_path('m1 1 2 2l3 3', 2, 1, 10, 10), 'm12 11 4 2l6 3', 'относительные не сдвигаются, первая m — сдвигается');
eq(move_path('M0 0a5 5 0 015 5', 2, 2, 1, 1), 'M1 1a10 10 0 0 1 10 10', 'дуга со слитными флагами');

// ---------------------------------------------------------------------------
// Карта смещений
// ---------------------------------------------------------------------------

let size = 40, margin = 4, cols = size + margin * 2;
let pixels = new Uint8ClampedArray(cols * cols * 4);
for (let y = margin; y < cols - margin; y++) for (let x = margin; x < cols - margin; x++) pixels[(y * cols + x) * 4 + 3] = 255;
let distance = signed_distance(pixels, cols, cols);
eq([distance[(margin + 20) * cols + margin], distance[(margin + 20) * cols + margin - 1]], [1, -1], 'расстояние: внутри плюс, снаружи минус');

let options = { margin, reach: 10, depth: 10, shift_x: 0, shift_y: 0, shift_bezel: 8, bezel: 8, curve: 1 };
let map = map_pixels(distance, cols, cols, options);
let at = (x, y, data = map) => [...data.slice((y * size + x) * 4, (y * size + x) * 4 + 4)];
eq(at(20, 20), [128, 128, 0, 255], 'середина: сдвига нет, маска пустая');
eq([at(0, 20)[0] > 200, at(0, 20)[1], at(0, 20)[2]], [true, 128, 255], 'левая кромка: сдвиг вправо, внутрь');
eq([at(39, 20)[0] < 56, at(20, 0)[1] > 200, at(20, 39)[1] < 56], [true, true, true], 'правая, верхняя и нижняя — тоже внутрь');
eq(at(0, 20, map_pixels(distance, cols, cols, { ...options, depth: -10 }))[0] < 56, true, 'отрицательный depth — наружу');

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
