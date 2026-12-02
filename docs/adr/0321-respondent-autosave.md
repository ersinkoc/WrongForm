# ADR 0321 — Doldurma taslağını aynı oturumla otomatik kaydet

Durum: Kabul edildi

## Bağlam

Dolduran yazmayı sürdürürken taslak korunmalıdır. Aynı taslağa yazma istekleri farklı sırada sonuçlanabilir. Sayfa gizlendiğinde kullanılabilecek tarayıcı aktarımı sınırlıdır.

## Karar

Otomatik kayıt yalnız yayında etkin ve alan katkıları kullanılabilir formlarda çalışır. Motorun değer değişimi 2 sn bekler. Gerçek sayfa değişimi hemen kayıt ister. Aynı sekmedeki istekler sıraya girer. Çevrimdışı veya hatalı istekte son taslak ve sayfa etkin sekmenin belleğinde kalır. Bağlantı dönüşü son durumu kaydeder.

Sayfa gizlendiğinde veya kapanırken bekleyen en çok 64 KiB taslakta, aynı idempotent PUT ve Authorization başlığını koruyan keepalive fetch denenir. Önceki yazma sürüyorsa sırası korunur. Browser Beacon özel metot ve Authorization başlığı taşımaz. [Beacon](https://w3c.github.io/beacon/), [Fetch](https://fetch.spec.whatwg.org/).

## Sonuçlar

Bağlantı kesintisi doldurmayı engellemez. Kaydetme sonucu arayüzde duyurulur. Büyük son değişiklikler etkin sayfada normal PUT ile kaydedilir.
