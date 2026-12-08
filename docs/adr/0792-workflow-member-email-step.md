# ADR 0792 — Akıştan üye e-postası

Durum: Kabul edildi

## Bağlam

Bir akış, yeni görev açmadan uygun ekip üyelerine çalışma alanındaki bir yanıtı e-postayla bildirebilmelidir.

## Karar

Bildirim adımının e-posta kanalı, etkin yanıt okuyucularından e-postayı açmış kişilere mevcut kalıcı SMTP işini çıkarır. Günlük özet seçiliyse mevcut özet işi kullanılır. Adım, iş kabul edildiğinde ilerler. İşleyici teslimden önce üyeyi ve kaynak kapsamını tekrar denetler.

## Sonuçlar

E-posta giriş gerektiren bir bağlantı taşır. Ham yanıt, ek ve alıcı adresi olay verisinde bulunmaz. Yeniden deneme yeni bildirim işi çıkarmaz.
