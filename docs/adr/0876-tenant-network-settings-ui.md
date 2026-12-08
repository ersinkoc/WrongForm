# ADR 0876 — Kuruluş ağ ayarı arayüzü

Durum: Kabul edildi

## Bağlam

Kuruluş ağ kuralı API üzerinden düzenlenebiliyor. Yönetici aynı ayarı kuruluş arayüzünde görmeli.

## Karar

Genel ayarlar erişim modunu ve satır başına bir CIDR alanını açılır kartta sunar. Kayıt güncel ETag'i taşır. Sunucu düzeltilebilir bir hatayla yanıt verirse girilen adresler formda kalır. Kuruluş değişimi düzenleyiciyi sıfırlar.

## Sonuçlar

Mobil ve masaüstü kullanıcıları aynı formu kullanır. Yönetici ağ sınırının yönetim erişimini etkilediğini kayıttan önce görür.
