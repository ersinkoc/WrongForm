# ADR 0793 — Yanıt sahibine iş akışı durum e-postası

Durum: Kabul edildi

## Bağlam

Yanıt sahibi, takip sayfasını tekrar tekrar açmadan iş akışının durumu değiştirdiğini öğrenebilmelidir.

## Karar

Yayımlanmış akışta takip ve durum e-postası açıkken gerçek bir durum değişikliği özel e-posta işi çıkarır. İş, yanıtın özgün doğrulanmış alıcısını ve geçerli takip kapsamını yeniden denetler. E-posta yalnız yanıt numarası ve mevcut takip bağlantısını taşır.

## Sonuçlar

Varsayılan kapalıdır. Eski durum, iptal, silinmiş yanıt veya geçersiz takip bağlantısı teslim edilmez. Alıcı adresi, yanıt değerleri ve açık takip anahtarı olay verisine yazılmaz.
