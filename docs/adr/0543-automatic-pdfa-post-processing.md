# ADR 0543 — Otomatik PDF'e arşiv üstverisi ve renk profili ekle

Durum: Kabul edildi

## Bağlam

Otomatik belge çıktısı seçilebilir metni ve sayfa görünümünü korurken PDF/A-2b profilinden geçmeli.

## Karar

pdf-lib ile belge bilgisi ve XMP aynı üretim tarihini ve varsa aynı başlık, yazar, açıklama, anahtar sözcük, üretici ve oluşturucu değerlerini kullanır. sRGB çıktı profili Little CMS'in ürettiği yerel profildir. Çıktının kimliği PDF baytları, profil ve üretim zamanından hesaplanır. veraPDF, üretim ortamı dışında ayrı CI konteynerinde otomatik belgenin uyumunu sınar.

## Sonuçlar

Arşiv son işlemi sayfaları yeniden rasterize etmez. İlk doğrulama otomatik yerleşimi kapsar. Diğer yerleşim türleri bağımsız doğrulamadan geçene kadar bu uyumu ilan etmez.

[Little CMS API](https://www.littlecms.com/LittleCMS2.17%20API.pdf) · [veraPDF CLI](https://docs.verapdf.org/cli/)
