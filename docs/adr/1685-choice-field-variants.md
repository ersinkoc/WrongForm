# ADR 1685: Seçim alanlarının görünüm seçenekleri

Durum: Kabul edildi

## Bağlam

Anketler aynı soruyu düğme, resim veya açılır liste olarak göstermek ister (issue #8). Ayrı alan tipleri, görünüm değişince yanıtların ve kuralların taşınmasını gerektirirdi.

## Karar

- `radio` ve `checkboxes` alanlarına `variant: default | buttons | images | dropdown` eklenir. `select` zaten açılır listedir ve ilk üçünü alır. Değer sözleşmesi değişmez.
- Görünüm alanın ayarıdır, bu yüzden yayımlanan sürümle kilitlenir.
- Resim, seçeneğin var olan `image` alanındaki form görselidir. Seçeneğe `alt` metni eklenir. Yayın denetimi temiz dosyayı, resmi ve ana dildeki `alt` metnini zorunlu tutar ve dosyayı sürüme bağlar.
- Eksik `alt` uyarı yerine hatadır. Uyarı yayını durdurmaz ve erişilemez bir form yayına çıkardı.
- Alan denetimi görselleri SDK'daki isteğe bağlı `loadMedia` ile okur. Bir seçenekli alan birden çok görsel taşıdığı için alanın çizimi görselleri beklemez.
- Issue'da önerilen `fieldVariants` katkı noktası açılmaz. Başka eklentinin alanını çizen bir katkı, sürüm kilidi ve kaldırılma davranışı için ayrı karar ister. Eklentiler kendi alan tiplerini çizmeye devam eder.

## Sonuçlar

- Veri kümesi ve eklenti kaynaklı seçeneklerde resim yoktur. Bu alanlar `images` görünümünde etiketli kartlar gösterir.
- PDF çıktısı ve dışa aktarma görünümden etkilenmez.
- Seçili düğmenin üzerine gelindiğinde yazının okunmaz olması da düzeltildi.
