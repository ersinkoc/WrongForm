# 0118 — Doğrulanmış adrese eklenti bağlantısı

Durum: Kabul edildi

## Bağlam

Eklenti HTTP isteği, kurulumda verilen host izni ve çekirdek ağ politikasıyla sınırlıdır.

## Karar

RequestKit istek ve yönlendirme kipini taşır. Kernel her adımda URL ve DNS sonuçlarını denetler. Taşıma seçilen IP'ye doğrudan bağlanır, URL'deki Host ve TLS adını korur. Aynı süre ve boyut sınırı bütün çağrıyı kapsar.

## Sonuçlar

Genel olmayan adres için taşıma açılmaz. Yeni origin'e çağıranın başlıkları taşınmaz. Hata yanıtı hedef URL veya kimlik bilgisi içermez.

[IANA IPv4 özel amaçlı adresleri](https://www.iana.org/assignments/iana-ipv4-special-registry) · [IANA IPv6 özel amaçlı adresleri](https://www.iana.org/assignments/iana-ipv6-special-registry)
