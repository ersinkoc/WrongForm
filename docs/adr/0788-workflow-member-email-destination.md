# ADR 0788 — Üye e-postasında kuruluş hedefi

Durum: Kabul edildi

## Bağlam

Birden çok kuruluşa üye olan kişi, iş akışı e-postasını açtığında tarayıcıda başka bir kuruluş seçili olabilir.

## Karar

Üye e-postası hedef kuruluşu yönetim bağlantısında belirtir. Hedef geçerli profildeki üyelikle eşleşirse yönetim ekranı gereken yerde açık kuruluş geçişi sunar. Üyenin seçimi olağan CSRF korumalı oturum işlemini kullanır. Yanıt bağlantısı geçişten sonra açılır.

## Sonuçlar

Bağlantı oturum veya izin sağlamaz. Etkin kuruluş zaten hedefse yanıt doğrudan açılır. Erişimi olmayan kullanıcıya başka kuruluş içeriği veya adı gösterilmez.
