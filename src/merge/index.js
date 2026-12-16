// Слияние конфигов отдельным модулем: import { deepMerge } from '@cat-of-summer/st-script/merge'.
// Без Core и без DOM. CDN-сборка объявляет глобальную функцию window.deepMerge.
// Правила — в _traits/merge.js и docs/src/core/index.js.md.
import { deepMerge } from '../_traits/merge.js';

export { deepMerge };
export default deepMerge;
