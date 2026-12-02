/** Every kind of shop the API knows, with its label (api/src/modules/stores/presets.ts). */
export const BUSINESS_TYPES = [
  ['kirana', 'Grocery / kirana'],
  ['restaurant', 'Restaurant'],
  ['cafe', 'Café'],
  ['bakery', 'Bakery'],
  ['clothing', 'Clothing'],
  ['salon', 'Salon'],
  ['services', 'Services'],
  ['clinic', 'Doctor / clinic'],
  ['barber', 'Barber shop'],
  ['repair', 'Mechanic / repair'],
  ['pharmacy', 'Pharmacy / chemist'],
  ['electronics', 'Electronics & mobiles'],
  ['hardware', 'Hardware & paints'],
  ['stationery', 'Books & stationery'],
  ['sweets', 'Sweets & snacks'],
  ['meat', 'Meat & fish'],
  ['fruits_veg', 'Fruits & vegetables'],
  ['dairy', 'Dairy & milk'],
  ['jewellery', 'Jewellery'],
  ['optical', 'Optical store'],
  ['florist', 'Flowers & gifts'],
  ['pet', 'Pet shop'],
  ['gym', 'Gym & fitness'],
  ['tutor', 'Coaching & classes'],
  ['laundry', 'Laundry & dry cleaning'],
  ['tailor', 'Tailor & boutique'],
  ['spa', 'Spa & wellness'],
  ['other', 'Something else'],
] as const satisfies readonly (readonly [string, string])[];

export type BusinessType = (typeof BUSINESS_TYPES)[number][0];

export const BUSINESS_TYPE_LABEL: Record<string, string> = Object.fromEntries(BUSINESS_TYPES);

export const businessTypeLabel = (type: string) => BUSINESS_TYPE_LABEL[type] ?? type;
