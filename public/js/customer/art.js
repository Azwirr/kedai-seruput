// Flat illustrations for the menu cards, one shape per category, coloured per item
// (milky coffee, black coffee, tea, lemon, chocolate, seblak broth...) so the cards don't all look alike.
// A real photo replaces them when public/img/menu/<item id>.jpg (or .png/.webp) exists.
const INK = '#1f4d43';

// Colours per item, picked from words in the item name. a = main fill, b = accent.
const TONES = [
  [/gula aren|susu|latte/i, { a: '#b07a4f', b: '#e0661f' }],
  [/americano/i, { a: '#3b2314', b: '#2f7d6d' }],
  [/cappuccino/i, { a: '#ead6b5', b: '#f6c453' }],
  [/tubruk|hitam|black/i, { a: '#24140b', b: '#4f9a5a' }],
  [/teh tarik/i, { a: '#d29a5c', b: '#e0661f' }],
  [/lemon|jeruk/i, { a: '#f2c230', b: '#4f9a5a' }],
  [/teh|tea/i, { a: '#b5651d', b: '#c8452f' }],
  [/cokelat|coklat|chocolate/i, { a: '#6b3a1e', b: '#f6c453' }],
  [/seblak/i, { a: '#c8452f', b: '#2f7d6d' }],
  [/nasi/i, { a: '#d9a441', b: '#e0661f' }],
  [/mie|mi |noodle/i, { a: '#f0c45a', b: '#4f9a5a' }],
  [/pempek/i, { a: '#e9c88a', b: '#c8452f' }],
  [/roti|toast/i, { a: '#d9a441', b: '#6b3a1e' }],
  [/kentang|fries/i, { a: '#f6c453', b: '#c8452f' }],
  [/pisang|banana/i, { a: '#e9a23b', b: '#e0661f' }],
];
const DEFAULT_TONE = { coffee: { a: '#6b3a1e', b: '#e0661f' }, 'non-coffee': { a: '#2f7d6d', b: '#f6c453' }, food: { a: '#f6c453', b: '#e0661f' }, snacks: { a: '#e9a23b', b: '#e0661f' } };

const toneFor = (name, category) => TONES.find(([re]) => re.test(name || ''))?.[1] || DEFAULT_TONE[category] || DEFAULT_TONE.snacks;

const steam = (y) =>
  `<path class="steam" d="M44 ${y}c-3 5 3 8 0 13M58 ${y - 4}c-3 5 3 8 0 13M72 ${y}c-3 5 3 8 0 13" stroke="#c2510f" stroke-width="3.5" stroke-linecap="round" fill="none"/>`;

const SHAPES = {
  coffee: ({ a, b }) => `
    <ellipse cx="60" cy="80" rx="34" ry="6" fill="${INK}" opacity=".14"/>
    ${steam(24)}
    <path d="M86 50h5a10 10 0 0 1 0 20h-7" stroke="${INK}" stroke-width="6" fill="none" stroke-linecap="round"/>
    <path d="M30 42h58v16a22 22 0 0 1-22 22H52a22 22 0 0 1-22-22z" fill="#fff" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
    <path d="M32.5 52h53" stroke="${b}" stroke-width="7"/>
    <ellipse cx="59" cy="42" rx="29" ry="5" fill="${a}" stroke="${INK}" stroke-width="4"/>`,
  'non-coffee': ({ a, b }) => `
    <ellipse cx="60" cy="84" rx="26" ry="5" fill="${INK}" opacity=".14"/>
    <path d="M67 12l-6 30" stroke="${b}" stroke-width="5" stroke-linecap="round"/>
    <path d="M38 30h44l-6 50a6 6 0 0 1-6 5H50a6 6 0 0 1-6-5z" fill="#fff" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
    <path d="M41.5 46h37l-4.4 33a3 3 0 0 1-3 2.6H49a3 3 0 0 1-3-2.6z" fill="${a}"/>
    <rect x="47" y="50" width="11" height="11" rx="2.5" fill="#fff" opacity=".75" transform="rotate(-12 52 55)"/>
    <rect x="61" y="58" width="11" height="11" rx="2.5" fill="#fff" opacity=".75" transform="rotate(10 66 63)"/>
    <circle cx="80" cy="30" r="7" fill="${b}" stroke="${INK}" stroke-width="3"/>`,
  food: ({ a, b }) => `
    <ellipse cx="60" cy="84" rx="38" ry="5" fill="${INK}" opacity=".14"/>
    ${steam(18)}
    <path d="M78 10L56 44M88 14L62 46" stroke="#6b3a1e" stroke-width="4" stroke-linecap="round"/>
    <path d="M30 48c4-8 14-10 30-10s26 2 30 10" fill="${a}" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
    <circle cx="48" cy="44" r="4" fill="#4f9a5a"/><circle cx="70" cy="42" r="4.5" fill="#c8452f"/><circle cx="60" cy="40" r="3" fill="#fff"/>
    <path d="M24 48h72a36 30 0 0 1-72 0z" fill="${b}" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
    <path d="M40 58h40" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".7"/>`,
  snacks: ({ a, b }) => `
    <ellipse cx="60" cy="80" rx="42" ry="9" fill="#fff" stroke="${INK}" stroke-width="4"/>
    <ellipse cx="44" cy="66" rx="17" ry="9" fill="${a}" stroke="${INK}" stroke-width="4" transform="rotate(-18 44 66)"/>
    <ellipse cx="75" cy="66" rx="17" ry="9" fill="${a}" stroke="${INK}" stroke-width="4" transform="rotate(16 75 66)"/>
    <ellipse cx="60" cy="54" rx="17" ry="9" fill="${b}" stroke="${INK}" stroke-width="4"/>
    <path d="M52 52l4-2M62 52l4-2M40 64l4-2M72 64l4-2" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".8"/>
    <path d="M86 22l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" fill="#f6c453"/>`,
};

/** The illustration for a category, coloured for the item called `name` (optional). */
export function artSvg(category, name = '') {
  const shape = SHAPES[category] || SHAPES.snacks;
  return `<svg viewBox="0 0 120 96" aria-hidden="true" focusable="false">${shape(toneFor(name, category))}</svg>`;
}

// String lights along the top of the green header: one warm bulb under each dip of the wire
// (the wire itself is a repeating background, 80px per dip). Redrawn when the width changes.
const BULBS = ['#ffd36b', '#ff9a4d', '#fff2c4', '#a6e3b0'];
export function hangLights(el) {
  if (!el) return;
  const draw = () => {
    const count = Math.ceil(el.clientWidth / 80);
    if (el.childElementCount === count) return;
    el.innerHTML = Array.from({ length: count }, (_, i) => {
      const color = BULBS[i % BULBS.length];
      const delay = ((i * 0.37) % 2.6).toFixed(2);
      return `<span class="bulb" style="left:${i * 80 + 40}px;--bulb:${color};animation-delay:-${delay}s"></span>`;
    }).join('');
  };
  draw();
  let timer = null;
  addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(draw, 150);
  });
}

/** The picture for a menu item: its photo when there is one, otherwise its illustration. */
export function itemPicture(item) {
  if (typeof item.image === 'string' && /^\/img\/menu\/[\w-]+\.(jpe?g|png|webp)$/i.test(item.image)) {
    return `<img src="${item.image}" alt="" loading="lazy" decoding="async">`;
  }
  return artSvg(item.category, item.name);
}
