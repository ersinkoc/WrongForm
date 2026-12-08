# ADR 0839 — Hassas katılımcı eklerini özel depoda şifrele

Durum: Kabul edildi

## Bağlam

Yayının hassas alanı bir dosya alabilir. İlk kabul, tarama, geçici kopya temizliği ve gizlilik arşivi gerçek içeriğin biçimini bilmelidir.

## Karar

Sunucu hassasiyeti kesinleşmiş yayın ve yükleme yolu üzerinden çözer. Kabul edilen kanonik dosyayı etkin kuruluş anahtarıyla şifreler. Özgün boyutu ve içerik özetini korur, dosyada anahtar sürümünü kaydeder. Tarayıcı yalnız uygulama bağlantısıyla akışı alır. Tarama ve yetkili gizlilik arşivi zarfı sunucuda açar. Tamamlanmış geçici yükleme, kanonik şifreli boyut doğrulandığında temizlenebilir.

## Sonuçlar

Yeni hassas ekler nesne deposunda şifreli durur. Eski kayıtlar mevcut biçimlerinde okunur. Şifreli indirme bütün akış olarak sunulur. Açık eklerde bayt aralığı desteği sürer.
