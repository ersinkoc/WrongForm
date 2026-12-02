# ADR 0318 — Kurulu olmayan yayın alanını yerinde göster

Durum: Kabul edildi

## Bağlam

Eski bir yayın dağıtımda artık bulunmayan bir eklenti sürümünü kilitleyebilir. Başlık, alan konumu ve hazır alanlar okunabilir kalmalıdır.

## Karar

Yayın kilidinde bulunmayan katkı için başka eklenti sürümü yüklenmez. Renderer mevcut olmayan alanlara hesaplamada bilinmeyen tip verir ve kendi yer tutucusunu gösterir. Doldurma görünümü eksik alanı bildirir. Eksik katkısı olan form gönderim aşamasına geçemez.

Yayınlanmış şema ve eklenti kilidi değişmez. Doğrulanmış mevcut katkılar normal olarak çalışır.

## Sonuçlar

Dolduran hangi alanın eksik olduğunu görür. Eski yayını incelemek için doğrulanmamış veya farklı sürümdeki kod çalıştırılmaz.
