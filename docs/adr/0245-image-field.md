# ADR 0245 — Yerel görsel alanı ve kırpma

Durum: Kabul edildi

## Bağlam

Form tasarımcısı görsel adedini, boyutu ve gerektiğinde kırpma oranını belirler. Form önizlemesi fotoğrafı seçildiği tarayıcıda gösterebilir.

## Karar

PNG, JPEG ve WebP desteklenir. İstemci görseli `createImageBitmap` ile açar, kırpma ve küçültme gerekiyorsa Canvas üzerinden yeniden kodlar. Dosya seçimi adet ve boyut sınırlarını işlem öncesi ve sonrası uygular. Kırpma Radix dialog, yakınlaştırma ve konum denetimleriyle düzenlenir.

Tarayıcıdaki geçici Blob yalnız etkin önizleme motorunun saklama alanında tutulur. Küçük resim Bitmap ile Canvas'a çizilir. `FileRef` boyut, dosya adı, MIME ve kimlik taşır. İptal edilen kırpma cevap oluşturmaz. Yerel önizleme kopyası kaldırılabilir.

## Sonuçlar

Form akışında önceki sayfaya dönüldüğünde etkin görsel gösterilir. Kaydedilen test senaryoları görsel baytlarını saklamaz. Sunucudaki yükleme ve görsel doğrulama Faz 3 ile bağlanır.

- [HTML ImageBitmap](https://html.spec.whatwg.org/multipage/imagebitmap-and-animations.html)
- [HTML Canvas](https://html.spec.whatwg.org/multipage/canvas.html)
