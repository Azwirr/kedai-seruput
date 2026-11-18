// Seed data for the menu. Prices are sample values in Rupiah and stock levels are placeholders;
// replace them with the cafe's real menu, or edit them on the staff Inventory page after the first run.

export const CATEGORIES = [
  { id: 'coffee', label: 'Coffee', icon: '☕' },
  { id: 'non-coffee', label: 'Non-Coffee', icon: '🍵' },
  { id: 'food', label: 'Food', icon: '🍛' },
  { id: 'snacks', label: 'Snacks', icon: '🍟' },
];

/** An item at or below this stock level shows as "Low stock" (the design's example: 8 is low, 15 is fine). */
export const DEFAULT_LOW_STOCK = 10;

const item = (id, name, category, price, description, stock = 30) => ({
  id,
  name,
  category,
  price,
  description,
  stock,
  lowStockAt: DEFAULT_LOW_STOCK,
});

export const MENU_SEED = [
  item('kopi-susu-gula-aren', 'Kopi Susu Gula Aren', 'coffee', 18000, 'Espresso, fresh milk and palm sugar syrup.'),
  item('americano', 'Americano', 'coffee', 15000, 'Double espresso with hot or iced water.'),
  item('cappuccino', 'Cappuccino', 'coffee', 20000, 'Espresso with silky steamed milk foam.'),
  item('kopi-tubruk', 'Kopi Tubruk Palembang', 'coffee', 12000, 'Traditional strong black coffee, served with the grounds.'),
  item('es-teh-manis', 'Es Teh Manis', 'non-coffee', 8000, 'Sweet iced tea.'),
  item('teh-tarik', 'Teh Tarik', 'non-coffee', 12000, 'Milk tea pulled to a frothy finish.'),
  item('es-lemon-tea', 'Es Lemon Tea', 'non-coffee', 12000, 'Iced black tea with fresh lemon.'),
  item('cokelat-panas', 'Cokelat Panas', 'non-coffee', 16000, 'Rich hot chocolate.'),
  item('nasi-goreng', 'Nasi Goreng Spesial', 'food', 22000, 'Fried rice with egg, chicken and crackers.'),
  item('seblak-palembang', 'Seblak Palembang', 'food', 18000, 'Spicy wet crackers with egg and vegetables.'),
  item('mie-goreng', 'Mie Goreng', 'food', 17000, 'Fried noodles with egg and vegetables.'),
  item('pempek-kapal-selam', 'Pempek Kapal Selam', 'food', 25000, 'Palembang fish cake with egg, served with cuko sauce.'),
  item('roti-bakar', 'Roti Bakar', 'snacks', 15000, 'Toasted bread with chocolate and cheese.'),
  item('pisang-goreng', 'Pisang Goreng', 'snacks', 10000, 'Crispy fried banana fritters.'),
  item('kentang-goreng', 'Kentang Goreng', 'snacks', 15000, 'Golden french fries.'),
];
