# ADR 0347 — İmza ve çizimde kalıcı yükleme ile güvenli değiştirme

Durum: Kabul edildi

## Bağlam

İmza ve çizim birer PNG dosya referansı üretir. Yeni çizim onaylanmadan önce mevcut değer kullanılabilir durumda kalmalıdır.

## Karar

Doldurma API'si yayımlanan imza ve çizim alanları için tek PNG referansına izin verir. Tuvalin 2048 × 2048 sınırını kapsamak için aktarım en çok 32 MiB olabilir. İsteğe bağlı `replaceFileId` metadata değeri, aynı oturumun aynı yayın alanına ait kabul edilmiş veya karantinadaki dosyayı belirtir.

Kota hesabı değiştirilen dosyayı alanın sayı sınırından düşer. Her iki nesne oturumun toplam bayt kotasına dahildir. Yeni dosya doğrulanıp yazılınca önceki kaydın durumu aynı PostgreSQL işleminde `deleted` olur. Yeni dosya reddedilirse veya aktarım kesilirse önceki referans korunur. Başka alan ve oturumun dosyası değiştirilemez. Etkin antivirüs varsa doğrulama, temiz tarama sonucu ile tamamlanır. Bkz. [ADR 0357](0357-file-scan-outbox.md).

Doldurma arayüzü mevcut referansı `UploadApi.upload(..., { replaceFileId })` ile iletir. Hata sonrasında yeniden deneme aynı PNG nesnesini kullanır. Gönderim sırasında Radix diyaloğu açık kalır. Çıkarma işlemi oturuma bağlı `remove` çağrısından sonra form değerini günceller.

## Sonuçlar

Tek referans taşıyan imza veya çizim alanı, geçici aktarım sırasında eski yanıtı korur. Dosyaların fiziksel saklama yaşam döngüsü kendi politikasına tabidir.
