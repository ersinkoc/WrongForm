# ADR 0691 — Yerel toplama ölçümünde model ölçüsü

Durum: Kabul edildi

## Bağlam

Bir tabloda farklı hücre değerleri görülmesi, modelin başka bir ölçü seçmesinden veya filtrenin farklı yanıtları kapsamasından kaynaklanabilir. Mevcut tablo ölçümü bu iki durumu ayırmaz.

## Karar

Sentetik yerel model koşusu, başarılı yanıtta kullanılan son planın ölçü işlemlerini ve alanlarını beklenen sorguyla karşılaştırır. Takma adlar ve sıralama eşleşmeye katılmaz. Plan metni veya alan değeri rapora yazılmaz. Sonuca isteğe bağlı bir ölçü eşleşmesi eklenir.

## Sonuçlar

Modelin ölçü seçimi tablo doğruluğu ve gizlilik eşiklerinden bağımsız izlenebilir. Önceki ve kayıtlı ölçüm dosyaları okunmaya devam eder.
