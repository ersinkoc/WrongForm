# ADR 0922 — Bölümlenmiş tablolar için gelecek UTC aylarını hazırla

Durum: Kabul edildi

## Bağlam

Aylık range ile bölümlenen bir tabloda yeni ayın ilk yazımı gelmeden bölüm hazır olmalıdır.

## Karar

Bakım işi mevcut UTC ayını ve sonraki üç ayı tamamlar. Yalnız beş çekirdek tablonun doğrulanmış `timestamptz` bölüm anahtarı işlenir. Sıradan ve eksik tablolar atlanır. Varsayılan bölümü olan veya aralıkları beklenen düzenle örtüşmeyen tablo değiştirilmez.

Yeni tablo doğrulanmış zaman sınırı ve zorunlu RLS ile hazırlanır. Kısa kilit beklemesi ve tablo başına işlem kilidiyle `ATTACH PARTITION` kullanılır. Uygulama rolü ana tablo üzerinden erişir.

## Sonuçlar

İş tekrar çalışabilir ve eski bölümleri kaldırmaz. Geçiş aracı ilk tarih aralığını ve benzersiz kimlikleri ayrı kurar. [PostgreSQL bölüm bakım işlemleri](https://www.postgresql.org/docs/18/ddl-partitioning.html)
