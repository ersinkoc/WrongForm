# 0147 — Formlar sayfasında yeni taslak

Durum: Kabul edildi

## Bağlam

Form listesinde editörler yeni bir taslakla başlayabilmeli. Çalışma alanı yönetim API'si ayrı bir yetki ister.

## Karar

- Formlar sayfası `forms:read` veya `forms:create` olan kişiye açılır. Her izin mevcut tenant ve çalışma alanı kapsamını korur. Okuma izni olanlara liste gösterilir. Oluşturma izni olanlar yeni taslak açabilir.
- Hedef listesi form oluşturma iznine göre okunur ve etkin adları içerir. Tek hedef varsa ek seçim istenmez. Birden fazla hedefte kullanıcı konumu seçer.
- Boş form oluşturma oturum dilini kullanır. Aynı başlık ve hedef için tekrar gönderimde aynı idempotency anahtarı kullanılır. Başarı onayı form adını gösterir ve varsa listeyi yeniler.

## Sonuçlar

İlk taslak ek bir yönetim ekranına girmeden oluşturulur. Şablon ve içe aktarma yolları ana faz görevinde kalır.
