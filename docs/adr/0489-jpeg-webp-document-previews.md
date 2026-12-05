# ADR 0489 — Otomatik belgede JPEG ve WebP önizlemesi

Durum: Kabul edildi

## Bağlam

Formun görsel alanı PNG, JPEG ve WebP kabul eder. Otomatik PDF önizlemesi bu biçimlerdeki durağan görselleri aynı belge bütçesiyle sunabilir.

## Karar

PNG bütçesi JPEG ve WebP ile paylaşılır. İşçi kanonik MIME türünün kayıtlı yanıtla ve başlık biçimiyle eşleşmesini arar. JPEG için sekiz bitlik standart, genişletilmiş veya progressive çerçeve başlığının ölçüleri okunur. WebP için kayıplı ve kayıpsız görüntü başlığı okunur. Genişletilmiş WebP tuvali varsa görüntüyle eşleşmelidir. Animasyon, okunamayan boyut veya limit aşımı halinde dosyanın ad ve boyutu basılır.

## Sonuçlar

Aynı özel dosya, SHA-256 ve çevrimdışı renderer denetimleri üç biçimde de uygulanır. Yerleşim, varlık yolunda MIME türüne karşılık gelen sabit bir uzantı kullanır.

- [JPEG bit akışı ve çerçeve başlığı](https://www.w3.org/Graphics/JPEG/itu-t81.pdf#page=39)
- [WebP kapsayıcısı](https://developers.google.com/speed/webp/docs/riff_container)
- [WebP kayıpsız bit akışı](https://developers.google.com/speed/webp/docs/webp_lossless_bitstream_specification)
