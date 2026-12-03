# ADR 0414 — Atomik dataset içe aktarma

Durum: Kabul edildi

## Bağlam

Büyük CSV ve JSON yüklemeleri, form seçeneklerine yalnız eksiksiz ve doğrulanmış bir sürüm olarak görünmelidir.

## Karar

Yetkili yükleme, en fazla 20 MiB UTF-8 gövde alır. Satırlar 500'lük gruplarla yeni sürüme yazılır. Upsert önceki sürümde kalan satırları aynı tenant ve dataset'ten kopyalar. Birleşik satır sınırı denetlenir. Sürüm ve etkin işaretçi tek işlemde güncellenir.

If-Match, veri sürümü ve kolon değişikliğini kapsar. İdempotency anahtarı yöntem, dataset ve gövde özetiyle eşleşir. Başarılı tekrar aynı sonucu döndürür. Satır listesi imleci dataset ve etkin sürüm kimliklerine bağlanır.

## Sonuçlar

Yenilik, eski veri sürümlerini silmez. Yanlış satır, yetkisiz işlem veya değişmiş revizyon hiçbir satırı etkin hale getirmez.
