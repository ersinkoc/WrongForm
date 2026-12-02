# ADR 0345 — Dosya alanında ilerleme, iptal ve yeniden deneme

Durum: Kabul edildi

## Bağlam

Dolduran, ekin hazırlanmasını, sunucuya aktarılmasını ve kabul sonucunu alanın içinde takip etmelidir. Ardışık dosyalardan birinin başarısız olması önceki başarılı ekleri etkilememelidir.

## Karar

Alan seçilen dosyaları sırayla işler. `UploadApi` ilerlemesi sunucunun onayladığı baytlardan gelir. İptal geçerli işlemi durdurur ve hazır tus adresi varsa isteğe bağlı `cancel(file)` işlemi onu kapatır. Geçici hatada aynı hazır `File`, yeniden denemede korunan aktarım adresiyle kullanılır. Alan başarıyla tamamlanan her eki ayrı kaydeder. Kayıtlı eki kaldırmadan önce `remove(fileId)` ile oturumun sunucu kaydı güncellenir.

Sürükle-bırak ve dosya seçici aynı akışı kullanır. İlerleme, iptal ve tekrar deneme kontrolü klavyeyle erişilir. Resim hazırlama, alanın boyut sınırını ve varsa Radix kırpma diyaloğunu kullanır. Dosya alanının veri şeması ve yayınlanan sürüm uyumluluğu korunur. İstemci kodu özete bağlı eklenti adresiyle yüklenir.

## Sonuçlar

Kullanıcı aktarımı kaybetmeden tekrar deneyebilir ve başarılı ekler görünür kalır. Tasarım ve salt okunur önizlemeler aynı veri modelini paylaşır.
