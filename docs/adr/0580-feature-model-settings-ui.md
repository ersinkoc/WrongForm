# ADR 0580 — Özellik bazında model ayarları

Durum: Kabul edildi

## Bağlam

Kuruluş yöneticisi, bütün AI özelliklerinin aynı modeli kullanmasına gerek kalmadan belirli bir iş için etkin sağlayıcı ve model seçebilmeli.

## Karar

AI ayarları varsayılan hedefi ve ayrı atanmış özellikleri gösterir. Bir özelliği eklemek eski hedefleri korur. Atamayı kaldırmak özelliği varsayılana bağlar. Değişiklikler mevcut `If-Match` revizyonuyla kaydedilir.

Her kayıtlı hedef kendi bağlantı denetimini ve sağlayıcının bildirdiği model yeteneklerini gösterir. Model kataloğu elle model girme olanağını korur. Sağlayıcı yapılandırması mevcut eklenti ayarlarında yönetilir.

## Sonuçlar

Özellik hedefleri mobil ve masaüstünde aynı ayarlardan yönetilir. Plan kotası ve bağlantı yetkileri mevcut kuruluş ayarlarında uygulanır.
