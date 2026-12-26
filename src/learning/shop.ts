// src/learning/shop.ts
// کاتالوگ خالص فروشگاه عقیق (G2)

export type ShopItemKind = "shield" | "theme" | "sound" | "debtFreeze";

export interface ShopItem {
  id: string;
  titleFa: string;
  descFa: string;
  price: number;
  kind: ShopItemKind;
}

export const SHOP_ITEMS: ShopItem[] = [
  {
    id: "shield",
    titleFa: "سپر محافظ چله",
    descFa: "محافظت از پیوستگی روزشمار چله در برابر یک روز غیبت",
    price: 30,
    kind: "shield",
  },
  {
    id: "theme_gold",
    titleFa: "تم طلایی صفحهٔ قرآن",
    descFa: "پس‌زمینهٔ کهربایی و طلایی ملایم هنگام مطالعهٔ متن قرآن (دائمی)",
    price: 50,
    kind: "theme",
  },
  {
    id: "theme_night",
    titleFa: "تم شبانهٔ صفحهٔ قرآن",
    descFa: "پس‌زمینهٔ تیرهٔ گرم با متن کرم برای مطالعهٔ آرام شبانه (دائمی)",
    price: 50,
    kind: "theme",
  },
  {
    id: "sound_soft",
    titleFa: "بستهٔ صدای ملایم",
    descFa: "صدای نرم‌تر و آرام‌تر هنگام ثبت پاسخ درست و غلط (دائمی)",
    price: 40,
    kind: "sound",
  },
  {
    id: "debt_freeze",
    titleFa: "استراحت یک‌روزهٔ مرورها",
    descFa: "به تعویق انداختن ۱ روزهٔ همهٔ کارت‌های مرور عقب‌افتاده و امروز (حداکثر یک بار در هر ۷ روز)",
    price: 40,
    kind: "debtFreeze",
  },
];
