// كون أسهم البورصة المصرية — كل الرموز دي اتأكدنا من وجودها حية على مصدر البيانات بأسعار بالجنيه المصري
export const UNIVERSE = [
  { symbol: "COMI", name: "البنك التجاري الدولي (CIB)", sector: "بنوك" },
  { symbol: "HRHO", name: "إي إف جي القابضة (هيرميس)", sector: "خدمات مالية" },
  { symbol: "ETEL", name: "المصرية للاتصالات", sector: "اتصالات" },
  { symbol: "TMGH", name: "مجموعة طلعت مصطفى القابضة", sector: "عقارات" },
  { symbol: "SWDY", name: "السويدي إليكتريك", sector: "صناعة" },
  { symbol: "ORAS", name: "أوراسكوم للإنشاء", sector: "مقاولات" },
  { symbol: "ABUK", name: "أبو قير للأسمدة", sector: "كيماويات وأسمدة" },
  { symbol: "SKPC", name: "سيدي كرير للبتروكيماويات", sector: "بتروكيماويات" },
  { symbol: "MFPC", name: "موبكو لإنتاج الأسمدة", sector: "كيماويات وأسمدة" },
  { symbol: "FWRY", name: "فوري لتكنولوجيا البنوك", sector: "تكنولوجيا" },
  { symbol: "CLHO", name: "مجموعة مستشفيات كليوباترا", sector: "رعاية صحية" },
  { symbol: "EMFD", name: "إعمار مصر للتطوير", sector: "عقارات" },
  { symbol: "PHDC", name: "بالم هيلز للتعمير", sector: "عقارات" },
  { symbol: "OCDI", name: "سوديك (السادس من أكتوبر)", sector: "عقارات" },
  { symbol: "ARCC", name: "العربية لأسمنت مصر", sector: "أسمنت" },
  { symbol: "CIEB", name: "كريدي أجريكول مصر", sector: "بنوك" },
  { symbol: "BTFH", name: "بيلتون القابضة", sector: "خدمات مالية" },
  { symbol: "EAST", name: "الشرقية للدخان", sector: "سلع استهلاكية" },
  { symbol: "EFIH", name: "إي فاينانس للاستثمارات الرقمية", sector: "تكنولوجيا مالية" },
  { symbol: "AMOC", name: "الإسكندرية للزيوت المعدنية", sector: "بترول وطاقة" },
  { symbol: "EGAL", name: "مصر للألومنيوم", sector: "معادن" },
  { symbol: "IRON", name: "الحديد والصلب المصرية", sector: "حديد وصلب" },
  { symbol: "RAYA", name: "راية القابضة", sector: "تكنولوجيا" },
  { symbol: "JUFO", name: "جهينة للأغذية", sector: "أغذية" },
  { symbol: "CCAP", name: "القلعة للاستثمارات المالية", sector: "خدمات مالية" },
  { symbol: "ADIB", name: "مصرف أبوظبي الإسلامي مصر", sector: "بنوك" },
  { symbol: "SAUD", name: "بنك البركة مصر", sector: "بنوك" },
  { symbol: "SPIN", name: "الإسكندرية للغزل والنسيج", sector: "نسيج" },
  { symbol: "ACAMD", name: "العربية لإدارة الأصول والتنمية", sector: "خدمات مالية" },
  { symbol: "UEFM", name: "مطاحن مصر العليا", sector: "أغذية" },
  { symbol: "ELSH", name: "الشمس للإسكان والتعمير", sector: "عقارات" },
  { symbol: "OLFI", name: "عبور لاند للأغذية", sector: "أغذية" },
  { symbol: "SCEM", name: "أسمنت سيناء", sector: "أسمنت" },
  { symbol: "SUGR", name: "الدلتا للسكر", sector: "أغذية" },
  { symbol: "NCCW", name: "النصر للأعمال المدنية", sector: "مقاولات" },
  { symbol: "DOMT", name: "دومتي (العربية للأغذية)", sector: "أغذية" },
  { symbol: "PRMH", name: "برايم القابضة", sector: "خدمات مالية" },
  { symbol: "ISPH", name: "ابن سينا فارما", sector: "رعاية صحية" },
  { symbol: "ATLC", name: "التوفيق للتأجير التمويلي", sector: "خدمات مالية" },
  { symbol: "KZPC", name: "كفر الزيات للمبيدات", sector: "كيماويات" },
  { symbol: "ORHD", name: "أوراسكوم للتنمية مصر", sector: "عقارات" },
  { symbol: "MTIE", name: "إم إم جروب للصناعة والتجارة", sector: "تجارة وصناعة" },
  { symbol: "ENGC", name: "أيقونة (الهندسية للإنشاء)", sector: "مقاولات" },
  { symbol: "ELEC", name: "إلكترو كابيل مصر", sector: "صناعة" },
];

export const bySymbol = new Map(UNIVERSE.map((u) => [u.symbol, u]));

export function yahooSymbol(symbol) {
  return symbol.endsWith(".CA") ? symbol : `${symbol}.CA`;
}

export function findSymbol(query) {
  if (!query) return null;
  const q = String(query).trim().toUpperCase();
  if (bySymbol.has(q)) return bySymbol.get(q);
  const byName = UNIVERSE.find((u) => u.name.includes(query));
  return byName || null;
}
