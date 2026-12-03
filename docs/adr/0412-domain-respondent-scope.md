# ADR 0412 — Özel hostta dolduran kapsamı

Durum: Kabul edildi

## Bağlam

Doğrulanmış host, belge açıldıktan sonra oturum, yükleme ve özel dosya isteklerinde de kuruluş sınırını korur.

## Karar

Özel host yalnız bağlı tenant'ın genel bağlantısından oturum başlatır. Dolduran kanıtı, hostun tenant kimliğiyle birlikte oturum lookup'ına girer. Yönetim API'si ve özel bağlantı adresleri ana kurulumda kalır.

Dosya yetkisi güncel oturum ve var olan imzalı adres denetiminden geçer. Özel host için kısa ömürlü bağlantı bu hostun HTTPS origin'ini kullanır ve uygulama üzerinden akıtılır. İmzadaki tenant ile hostun tenant'ı eşleşir. Depolama politikası ve CORS değişmez.

## Sonuçlar

Yayımlanmış form, dosya ve gönderi akışı doğrulanmış özel hostta çalışır. Ana kurulum adresindeki dosya bağlantısı ve yönetim davranışı korunur.
