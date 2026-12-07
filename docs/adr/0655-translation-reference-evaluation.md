# ADR 0655 — Form çevirisini aynı veri kümesiyle yerel modelde ölç

Durum: Kabul edildi

## Bağlam

Kayıtlı yanıtlar 300 sentetik metnin üç hedef dilde doğrulanmasını denetler. Üretim sağlayıcısının kabul edilen çıktı oranı ayrı ölçülmelidir.

## Karar

Aynı 900 satır, bulutu kapalı yerel Ollama modeli ve mevcut üretim çeviri akışında ölçülür. Bir veri parçasında sağlayıcının bütün yanıtı doğrulanamazsa ilgili kaynak satırları raporda eksik görünür. Üretim akışı, ifadelerin ve bağlantı hedeflerinin doğrulanmasını sürdürür.

## Sonuçlar

Rapor model özetini, kapsamı, ifade ve bağlantı korunumunu ve uzunluk uyarılarını taşır. Referans çalışması 900 kabul edilebilir satır gerektirir. Kayıtlı komut ve eşikleri korunur.
