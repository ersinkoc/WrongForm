# 0073 — Postgres kayan hız sınırı

Durum: Kabul edildi

## Bağlam

Yatay çalışan API süreçleri ortak kotaya tabidir. Sayaç anahtarı e-posta veya IP gibi verileri açık biçimde taşımamalıdır.

## Karar

Anahtar başına transaction kilidi al ve PostgreSQL saatiyle milisaniye kovalarından kayan pencereyi hesapla. Kabul kararını aynı transaction içinde kaydet. Özneleri kurulumdan türetilen HMAC ile özetle. Kısa süreç içi önbellek yalnız Postgres'in verdiği retleri tutar.

## Sonuçlar

Birden çok sunucu aynı kotayı paylaşır. Worker en uzun desteklenen pencerenin dışındaki sayaçları temizleyebilir. HTTP başlıkları bir sonraki kapasiteye kadar kalan saniyeyi bildirir.
