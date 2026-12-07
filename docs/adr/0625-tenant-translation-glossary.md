# ADR 0625 — Kuruluşun tercih edilen çeviri terimleri
Durum: Kabul edildi

## Bağlam

Aynı kuruluş kendi ürün ve süreç adları için farklı hedef dillerde tutarlı terimler kullanmak ister.

## Karar

Mevcut kuruluş AI ayarları altında bir hedef dil ve kaynak terim başına tek çeviri tanımlanır. Terimler ayrı ETag veya sağlayıcıya bağlanmaz. Sağlayıcı ayarını değiştirmek veya kapatmak sözlüğü korur. Terim değerleri ayar olayına yazılmaz.

## Sonuçlar

Kuruluş yöneticisi terimleri formdan bağımsız düzenleyebilir. Çeviri modeli yalnız ilgili hedef dilde ve kaynak metinde bulunan terimleri görür.
