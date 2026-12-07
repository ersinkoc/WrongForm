# ADR 0594 — Kuruluşun AI kullanım raporu

Durum: Kabul edildi

## Bağlam

Mevcut ayar ekranı kuruluşun kota sayacını gösteriyor. Token kullanımı, tahmini maliyetin kapsamı ve model dağılımı için kapanan denemelerden ayrı bir rapor gerekir.

## Karar

Rapor kuruluş RLS ve açık `tenant_id` filtresiyle kapanan sağlayıcı denemelerine bakar. Başarılı, başarısız ve iptal edilmiş denemeler sayılır. Kullanım bildiren ve fiyatı bilinen deneme sayıları ayrı gösterilir. USD mikrosu ile token toplamları tamsayı dizgesi olarak taşınır.

Ay rezervasyonun UTC dönemidir. Gün, denemenin UTC başlangıç tarihidir. Seçilen özellik, model veya gün kırılımı toplamla aynı veritabanı ifadesinden gelir. En fazla 100 satır döner. Aylık toplam bütün seçilen dönemi kapsar.

## Sonuçlar

Mevcut `/ai/usage` kota sözleşmesi devam eder. Rapor ay ve kırılım seçimini yeni kuruluş sayfasında sunar. Fiyatı bulunmayan veya kullanımı bildirilmeyen denemeler kapsam sayılarından anlaşılır.
