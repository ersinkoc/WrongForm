# ADR 0831 — Korumalı e-posta alanıyla gizlilik kapsamı eşle

Durum: Kabul edildi

## Bağlam

Gizlilik istekleri doğrulanmış alıcı ve özgün yayındaki e-posta alanlarıyla eşleşir. Şifreli e-posta değeri JSON sorgusunda görünmez. Kapsam saymak için yanıtı açmaya ihtiyaç yoktur.

## Karar

Korumalı e-posta alanlarının normalleştirilmiş değerlerini, gizlilik isteğiyle aynı kuruluş kapsamlı HMAC hesabına bağla. Özetleri yanıtla aynı işlemde güncelle. Eşlemeye mevcut açık e-posta ve yayın yollarının yanında HMAC eşitliğini ekle. Anonimleştirmede özetleri temizle.

## Sonuçlar

Tekrar satırlarında korunan e-posta da gizlilik kapsamına girer. Dizinde açık e-posta değeri veya şifreyi açmak için anahtar bulunmaz. Kuruluş dışındaki istekler aynı adres için farklı özet üretir.
