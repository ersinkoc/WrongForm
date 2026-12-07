# ADR 0715 — Sihirbaz üretiminde kısa öneri bağlamı kullan

Durum: Kabul edildi

## Bağlam

Tek sayfa için eklenen dil ve çıktı örnekleri, çok sayfalı sihirbaz önerilerinde alan yerleşimi doğruluğunu düşürdü.

## Karar

Boş sihirbaz üretimi kendi modunu araç şemasında bildirir. Sihirbaz, dil ekleme işlemini genel işlem listesinde alır ve çıktı QR yönergesini ilgili bir istek geldiğinde ekler.

## Sonuçlar

Model bağlamında sayfa yapısı için daha az ek yönerge bulunur. Üretilen çevirilerin dil eklemeleri inceleme ekranında görünür.
