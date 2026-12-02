# ADR 0350 — Form görsellerini çalışma alanına ve yayına bağla

Durum: Kabul edildi

## Bağlam

Form editörü içerik görseli ve çizim artalanı için dosya seçtirir. Yayınlanan form, katılımcının oturumuna sabitlenmiş sürümün görsellerini gösterebilmelidir.

## Karar

PNG, JPEG ve WebP yüklemeleri 8 MiB ile sınırlıdır. Sunucu gerçek türü doğrular, metaveriyi temizler, `file.beforeAccept` denetimini uygular ve özel depoda SHA-256 ile saklar. `form_media` sahipliği tenant ve çalışma alanı yabancı anahtarıyla sabitlenir. Yönetim formun çalışma alanında okuma veya düzenleme yetkisi ister. Liste ve imzalı önizleme güncel `clean` dosyalarla sınırlıdır.

Yayınlama, içerik görseli ve çizim artalanı referanslarının çalışma alanını, türünü ve durumunu denetler. Geçerli kimlikler yeni `form_version_media` eşlemesine aynı işlemde yazılır. Dolduran, oturumuna sabitlenen sürümde eşlemesi olan ve güncel `clean` durumunu koruyan görsel için kısa süreli önizleme bağlantısı alır.

Editörün Radix görsel penceresi seçilen dosyayı önizler. Aynı kontrol içerik görseli için kimliği, çizim artalanı için sunucunun tam `FileRef` değerini seçeneklere aktarır. Seçenekleri uygulamak bu değeri düzenlenebilir taslağa kaydeder.

## Sonuçlar

Düzenleyici, dosya referansını kütüphaneden seçer veya görsel yükler. Arka plan, çizim tuvalinde görünür ve kaydedilen PNG’ye işlenir. Taslaktan çıkarılan bir görsel daha önce yayımlanmış sürümlerde kullanılabilir.
