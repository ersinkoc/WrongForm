# ADR 0572 — Doğrulanmış alıcıya alındı PDF’sini ekle

Durum: Kabul edildi

## Bağlam

Alındı PDF’si, onay ekranındaki indirme tercihinden bağımsız olarak alıcının doğrulanmış adresine teslim edilebilmeli.

## Karar

Doğrulanmış alıcı ve yayımlanmış ek tercihi, aynı yanıt PDF işine e-posta yetkisi ekler. İş, onay ekranı erişimini ayrı saklar. İlk bildirim e-posta yetkisi olan belge işinin sonucunu bekler. Belge işçisi tek tamamlanma olayıyla özgün gönderim kaydını işaret eder. Teslim, alıcıyı ve özel PDF’nin bütünlüğünü yeniden denetler. Geçerli ek sınırı sekiz MiB’dir.

## Sonuçlar

İki tercih açıkken bir belge üretilir. Hazır ve geçerli PDF ekli alındı olarak gönderilir. Başarısız belge, eksiz alındı olarak teslim edilir.
