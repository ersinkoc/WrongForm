# ADR 0873 — Kuruluş ağ ayarı yönetimi

Durum: Kabul edildi

## Bağlam

Kuruluş ağ kuralı HTTP, sağlayıcı girişi ve gerçek zaman bağlantılarında uygulanıyor. Yöneticiler ağları uygulama içinden düzenleyebilmeli.

## Karar

Okuma ve yazım yalnız kuruluş yönetim yetkisine sahip tarayıcı oturumlarından yapılır. Yazım güncel kuruluş revizyonunu ve kaydeden yöneticinin güvenilir IP'sini kapsayan bir listeyi gerektirir. Boş liste kısıt koymaz. Ağ ayarı mevcut politikanın yalnız ağ listesini değiştirir.

## Sonuçlar

Yönetici kuralı kendi erişimini kapatmadan etkinleştirebilir. Eşzamanlı düzenlemeler sürüm kontrolüyle korunur. Denetim kaydı ağ adreslerini içermez.
