# ADR 0621 — Toplam yanıt sorgularında açık takvim bağlamı
Durum: Kabul edildi

## Bağlam

İlk yerel denemede küçük model yıl belirtilmeyen ayları farklı bir yıla bağladı. Yanıt sayısı için alanın benzersiz değerlerini saydı ve belirli bir ayı zaman serisine çevirdi.

## Karar

Plan istemi ikinci sürümde UTC istek gününü ve yılını alır. Yıl belirtilmezse mevcut UTC yılı kullanır. Plan örnekleri aralık filtresi, açık gruplama ve alan kullanmayan yanıt sayımını ayırır. Kategori filtreleri katalogda belirtilen saklanan değerleri kullanır.

## Sonuçlar

Model önceki güvenli sorgu protokolünü kullanır. Kayıtlı deneme ve gizlilik eşikleri aynı kalır. Gerçek performans ayrıca raporlanır.
