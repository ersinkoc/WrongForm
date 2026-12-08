# ADR 0940 — Webhook teslimatlarının özel aylık kopyası

Durum: Kabul edildi

## Bağlam

Webhook işçisi teslimatları yeni aylık tablo hazırlanırken işlemeye devam eder. Hazırlık istek gövdelerini ve yeniden deneme durumunu aynı veritabanındaki özel kopyada korur.

## Karar

Gölge tablonun anahtarı `(id, created_at)` olur. Geçmiş ve yaklaşan UTC ayları ile geçici varsayılan bölüm hazırlanır. Yeni teslimatlar, durum güncellemeleri ve kaldırmalar aynı işlemde yansır. Gölge, teslimat tarama indekslerini ve uca olan başvuruyu taşır.

## Sonuçlar

Gölgeye uygulama rolü erişemez. İlk teslimat, yeniden teslimat ve deneme ilişkileri etkin tabloda korunur. Tarihsel kopyalama ve bu ilişkilerin taşınması sonradan doğrulanır.
