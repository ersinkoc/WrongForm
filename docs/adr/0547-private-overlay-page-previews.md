# ADR 0547 — Yetkili PDF sayfasını özel PNG olarak sun

Durum: Kabul edildi

## Bağlam

Yerleşim editörü kaynak PDF'in seçilen sayfasını fiziksel ölçekte göstermeli.

## Karar

Sayfa ucu form okuma ve belge yönetme yetkisini, temiz kaynak kaydını ve etkin sağlayıcıları her seferinde denetler. Depodaki PDF özetle doğrulanır. Seçilen sayfa mevcut raster taşımasında 120 DPI PNG olur. Görünüm akışı bulunmayan boş PDF alanı sayfaya boş olarak aktarılır. 1 MiB'a kadar PNG, 24 öğelik LRU'da on dakika saklanır. Kapsam, sayfa, dosya özeti ve sağlayıcılar önbellek eşleşmesine katılır.

## Sonuçlar

Tarayıcı yalnız PNG alır ve yanıtı önbelleğe almaz. Büyük geçerli PNG ilk yanıtta kullanılabilir. Sağlayıcı değişikliği ve kaynak kapsamı yeniden değerlendirilir.
