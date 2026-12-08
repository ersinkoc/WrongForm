# ADR 0975 — Özel veritabanına taşıma öncesi hazırlık denetimi

Durum: Kabul edildi

## Bağlam

Kurulum, çevrimdışı taşıma penceresini başlatmadan önce hedefin kuruluş için ayrıldığını ve her iki veritabanının aynı kalıcı şema migration kayıtlarına sahip olduğunu doğrulayabilmelidir.

## Karar

`wrongform tenant-database preflight` paylaşılan kaynakta silinmemiş bir kuruluş arar. Ayrı hedefte fiziksel sahiplik kaydı kuruluş ve hedef adıyla eşleşir. Çekirdek ve eklenti migration kayıtları sahip, ad ve sağlama toplamı ile karşılaştırılır. Eksik, fazla veya farklı kayıt işlemi başarısız kılar. Denetimler salt okunur anlık görüntülerden yapılır.

## Sonuçlar

Çıktı kuruluş kimliğini, hedef adını ve eşleşen migration sayısını içerir. Kuruluş satırlarını taşımak için bakım penceresinde aynı koşullar yeniden doğrulanır.
