# 0166 — Taslak işlem etiketinin uzunluğu

Durum: Kabul edildi

## Bağlam

Taslak HTTP ve WebSocket protokolü 200 Unicode kod noktasına kadar işlem etiketi kabul ediyor. Arayüz, işlem etiketinde eylemi ve alan adını birleştirdiğinde bu sınıra takılabiliyor.

## Karar

Builder store, işlemi kuyruğa alırken etiketi ortak protokol sınırına indirir. Geçersiz Unicode dizileri etiket hazırlanırken düzeltilir. Aynı işlem etiketi canlı, HTTP ve yeniden gönderim yollarında kullanılır.

## Sonuçlar

Uzun alan adlarıyla yapılan eylemler kaydolur. Alan adı şema içinde tam olarak korunur. Sunucunun doğrulama sınırı sürer.
