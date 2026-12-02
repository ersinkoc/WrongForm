# ADR 0290 — Builder AI akış uçları

Durum: Kabul edildi

## Bağlam

Tarayıcı formu üretirken, seçili alanı düzenlerken ve sohbet ederken ilerleme ile sonucu akıştan alır. Ağ çağrısından önce erişim ve kesin taslak revizyonu belirlenmeli.

## Karar

Üç POST rotası ortak AI yetkisi ve ilgili çalışma alanı iznini doğrular. İstek bağlamı ile taslak kısa bir veritabanı işlemi içinde okunur. Model akışı transaction kapandıktan sonra başlar.

SSE olayları tek satır JSON taşır. Gövde ve izin hataları HTTP Problem Details, akış hataları sınırlı bir kodla SSE olur. HTTP iptali, tüketicinin kapanışı ve 120 saniye zaman sınırı sağlayıcıya iletilir. İstek metni 6.000 karakter, sohbet geçmişi 12 mesaj ve alan seçimi 128 kimlikle sınırlıdır. Gövde sınırı üretim ve düzenlemede 64 KiB, sohbette 512 KiB olur.

## Sonuçlar

Kota ve iptal ortak gateway’den geçer. Öneri gerçek revizyonla normal düzenleyicide sonradan uygulanabilir. Üretim sırasında form veya taslak işlemi açılmaz.
