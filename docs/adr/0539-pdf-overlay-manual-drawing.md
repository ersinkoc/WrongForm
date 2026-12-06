# ADR 0539 — PDF sayfasına bağlı içerik çiz

Durum: Kabul edildi

## Bağlam

Koordinatla yerleştirilen alanlar, AcroForm bulunmayan PDF'lerde de metin, işaret, görsel ve doğrulama QR'ı üretebilmeli.

## Karar

Elle yerleşimler, ölçülen sayfa koordinatında sırayla uygulanır. Metin sığdırma ve kutucuk düzenini paylaşır. İşaretler çizgi veya dolgu olarak basılır. Görsel alan içine oranı korunarak sığar. QR modülleri, dört modül boşlukla basılır. İşçi görseli yerel, güvenli PNG veya JPEG baytları olarak sağlar.

## Sonuçlar

Eklenti uzak varlık okumaz. Yerleşim rengi ve hizası korunur. QR, bir PDF adresi veya izinli WFX dizgesiyle çalışır.
