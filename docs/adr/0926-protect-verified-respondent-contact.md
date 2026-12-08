# ADR 0926 — Doğrulanmış hassas ziyaretçi iletişim değerini koru

Durum: Kabul edildi

## Bağlam

Bir yayındaki hassas e-posta veya telefon, yanıt değerinin yanında ziyaretçi doğrulamasından sonra oturum kaydında da bulunabilir. Taslak ve gönderim zarfının bu kopyayı açık bırakmaması gerekir.

## Karar

İletişim alanı yayımlanmış şemada hassassa doğrulanmış değer kuruluş anahtarıyla ayrı amaç kapsamına bağlanır. Zarf, kuruluş, ziyaretçi oturumu, form yayını, kanal ve anahtar sürümüyle doğrulanır. Hassas doğrulanmış e-posta yanıtın açık alıcı üstverisine yazılmaz. Yetkili ziyaretçi ve mevcut hassas yanıt erişim denetiminden geçen işlem bu değeri açabilir. Doğrulama bilgisine ihtiyaç duymayan bir işlem yalnız kanal durumunu kullanır.

## Sonuçlar

Mevcut doğrulama kayıtları okunabilir. Sıradan alanların doğrulama biçimi ve başarısız kod sayacı korunur. PostgreSQL dökümü, doğrulanmış hassas değerin oturumda ve sonrasında açık biçimde yer almadığını sınar.
